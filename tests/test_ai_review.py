"""Offline regressions. Only tests.live_ollama starts the real model."""

from io import BytesIO
import json
import unittest
from unittest.mock import MagicMock, patch

from app.services.ai_review import INPUT_BYTES, Selection, review_pages
from app.services.ollama import HOST, MAX_RESPONSE, MODEL, LocalOllama, ollama
from app.services.pdf_extraction import PageText
from app.services.policy_text import Passage, Source
from tests.pdf_samples import declarations, make_pdf, manual_regression, schedule
from tests.test_extraction import post_files, read


def reply(*ids):
    return {
        "done": True, "done_reason": "stop", "model": MODEL,
        "message": {"role": "assistant", "content": json.dumps({"passage_ids": ids})},
    }


def page(text, number=1):
    return PageText(page_number=number, text=text, status="ok")


class ReviewTests(unittest.TestCase):
    def test_multiple_pages_original_offsets_unicode_and_prompt_data(self):
        pages = [page("First line\n  - You must notify the insurer"),
                 page("within 48 hours of discovery.\n📄 Keep receipts.", 2)]
        with patch.object(ollama, "chat", return_value=reply(3, 2)) as chat:
            result = review_pages(pages)
        self.assertEqual(result.status, "complete")
        self.assertEqual(len(result.highlights), 2)
        first, second = result.highlights
        self.assertEqual([s.page_number for s in first.sources], [1, 2])
        self.assertEqual(second.quote, "📄 Keep receipts.")
        for group in result.highlights:
            for s in group.sources:
                self.assertTrue(pages[s.page_number - 1].text.startswith(s.quote, s.offset))
        messages, schema, _ = chat.call_args.args
        self.assertEqual(schema, Selection.model_json_schema())
        self.assertEqual(json.loads(messages[1]["content"])[1]["text"], first.quote)

    def test_reject_invalid_or_fabricated_selections(self):
        for content in ['{"passage_ids":[0]}', '{"passage_ids":[2]}',
                        '{"passage_ids":[true]}', '{"passage_ids":["1"]}',
                        '{"passage_ids":[1,1]}', '{"passage_ids":[1],"amount":"$9999"}',
                        '{"quote":"You have full coverage."}', '[]', 'not json']:
            with self.subTest(content=content), patch.object(
                ollama, "chat", return_value={"message": {"content": content}}
            ):
                result = review_pages([page("No coverage.")])
                self.assertEqual(result.status, "unavailable")
                self.assertFalse(result.highlights)

    def test_mismatched_source_is_rejected(self):
        for number, offset, quote in [(99, 0, "Not covered"), (1, 1, "Not covered"),
                                      (1, 0, "Covered"), (1, 0, "")]:
            source = Source(page_number=number, offset=offset, quote=quote)
            with patch("app.services.ai_review.passages", return_value=[[Passage([source])]]), \
                    patch.object(ollama, "chat", return_value=reply(1)):
                self.assertEqual(review_pages([page("Not covered")]).status, "unavailable")

    def test_non_text_files_do_not_start_ollama(self):
        with patch.object(ollama, "chat") as chat:
            for data in (make_pdf(":image"), b"", make_pdf("Locked", encrypted=True), b"invalid"):
                self.assertEqual(review_pages(read(data).pages).status, "skipped")
            chat.assert_not_called()

    def test_no_selections_and_partial_pages(self):
        with patch.object(ollama, "chat", return_value=reply()):
            result = review_pages([page("Nothing to report.")])
            self.assertEqual(result.status, "complete")
            self.assertEqual(result.highlights, [])
        with patch.object(ollama, "chat", return_value=reply(1)):
            result = review_pages(read(make_pdf(":image", "Keep receipts.")).pages)
            self.assertEqual(result.status, "partial")
            self.assertEqual(result.highlights[0].sources[0].page_number, 2)

    def test_batches_isolate_ids_and_keep_valid_prior_selections(self):
        pages = [page("A" * 4000), page("B" * 4000, 2)]
        for second, status in [(reply(2), "complete"), (reply(1), "partial"), (TimeoutError(), "partial")]:
            with patch.object(ollama, "chat", side_effect=[reply(1), second]) as chat:
                result = review_pages(pages)
                self.assertEqual(chat.call_count, 2)
                self.assertEqual(result.status, status)
                self.assertEqual(len(result.highlights), 2 if status == "complete" else 1)
                for call in chat.call_args_list:
                    self.assertLessEqual(len(call.args[0][1]["content"].encode()), INPUT_BYTES)

    def test_never_truncate_oversize_clause(self):
        with patch.object(ollama, "chat", return_value=reply(2)) as chat:
            result = review_pages([page("🛡" * 2000), page("Keep receipts.", 2)])
            self.assertEqual(result.status, "partial")
            self.assertEqual(result.highlights[0].quote, "Keep receipts.")
            self.assertNotIn("🛡", chat.call_args.args[0][1]["content"])

    def test_concurrent_request_falls_back(self):
        with ollama.lock, patch.object(ollama, "chat") as chat:
            self.assertEqual(review_pages([page("Text")]).status, "unavailable")
            chat.assert_not_called()


class UploadReviewTests(unittest.IsolatedAsyncioTestCase):
    async def test_opt_in_preserves_all_original_results_even_on_failure(self):
        files = [("same.pdf", declarations()), ("bad.pdf", b""),
                 ("same.pdf", schedule()), ("manual.pdf", manual_regression())]
        with patch.object(ollama, "chat", side_effect=[reply(1), TimeoutError("private"), reply(1)]) as chat:
            _, _, original = await post_files(files)
            chat.assert_not_called()
            self.assertNotIn("ai_review", original["documents"][0])
            status, headers, reviewed = await post_files(files, ai_review=True)
        self.assertEqual(status, 200)
        self.assertEqual(headers[b"cache-control"], b"no-store")
        self.assertEqual(chat.call_count, 3)
        self.assertNotIn("same.pdf", str(chat.call_args_list))
        self.assertNotIn("TEST-100", str(chat.call_args_list[1]))
        self.assertNotIn("private", json.dumps(reviewed))
        reviews = [d.pop("ai_review") for d in reviewed["documents"]]
        self.assertEqual([r["status"] for r in reviews], ["complete", "skipped", "unavailable", "complete"])
        self.assertEqual(reviews[3]["highlights"][0]["sources"][0]["quote"], "Expiration Date: July 1, 2027")
        self.assertEqual(reviewed, original)


class LocalRuntimeTests(unittest.TestCase):
    disabled = {"cloud": {"disabled": True}}
    local = {"name": MODEL, "details": {"family": "qwen3"}}

    def setUp(self):
        self.client = LocalOllama()
        self.client.process = MagicMock()
        self.client.process.poll.return_value = None

    def test_refuse_unverified_cloud_status_before_sending_content(self):
        for status in [{}, {"cloud": {"disabled": False}}, {"cloud": {"disabled": "true"}}]:
            process = self.client.process = MagicMock()
            process.poll.return_value = None
            with patch.object(self.client, "_request", return_value=status) as request:
                with self.assertRaises((KeyError, ValueError)):
                    self.client.chat(["private"], {}, 5)
                request.assert_called_once_with("/api/status")
                process.terminate.assert_called_once()

    def test_server_is_private_and_reused_until_shutdown(self):
        client = LocalOllama()
        with patch("app.services.ollama.shutil.which", return_value="/bin/ollama"), \
                patch("app.services.ollama.socket.socket") as socket, \
                patch("app.services.ollama.subprocess.Popen") as launch, \
                patch.object(client, "_request") as request:
            sock = socket.return_value.__enter__.return_value
            sock.getsockname.return_value = (HOST, 12345)
            launch.return_value.poll.return_value = None
            client.start()
            client.start()
            sock.bind.assert_called_once_with(("127.0.0.1", 0))
            launch.assert_called_once()
            self.assertEqual(launch.call_args.args[0], ["/bin/ollama", "serve"])
            env = launch.call_args.kwargs["env"]
            self.assertEqual(env["OLLAMA_HOST"], "127.0.0.1:12345")
            self.assertEqual(env["OLLAMA_NO_CLOUD"], "1")
            self.assertNotIn("OLLAMA_DEBUG", env)
            request.assert_called_once_with("/api/version", timeout=1)
            client.stop()
            client.stop()
            launch.return_value.terminate.assert_called_once()
            launch.return_value.wait.assert_called_once()

    def test_missing_installation_falls_back_without_launch(self):
        with patch("app.services.ollama.shutil.which", return_value=None), \
                patch("app.services.ollama.subprocess.Popen") as launch:
            self.assertEqual(review_pages([page("No coverage.")]).status, "unavailable")
            launch.assert_not_called()

    def test_missing_or_remote_model_never_pulls_or_chats(self):
        for models in [[], [dict(self.local, remote_host="remote")],
                       [dict(self.local, remote_model="other")], [dict(self.local, name="other")]]:
            with patch.object(self.client, "_request", side_effect=[self.disabled, {"models": models}]) as request:
                with self.assertRaises(ValueError):
                    self.client.chat(["private"], {}, 5)
                self.assertEqual([c.args for c in request.call_args_list], [("/api/status",), ("/api/tags",)])

    def test_only_schema_constrained_local_chat(self):
        with patch.object(self.client, "_request", side_effect=[
            self.disabled, {"models": [self.local]}, reply(1)
        ]) as request:
            self.client.chat(["text"], Selection.model_json_schema(), 5)
            path, body = request.call_args.args
            self.assertEqual(path, "/api/chat")
            self.assertEqual(body["model"], MODEL)
            self.assertEqual(body["format"], Selection.model_json_schema())
            self.assertNotIn("tools", body)
            self.assertFalse(body["stream"])
            self.assertFalse(body["think"])

    def test_reject_incomplete_or_wrong_model(self):
        for bad in [dict(reply(), done=False), dict(reply(), done_reason="length"),
                    dict(reply(), model="other"), dict(reply(), error="private")]:
            with patch.object(self.client, "_request", side_effect=[
                self.disabled, {"models": [self.local]}, bad
            ]), self.assertRaises(ValueError):
                self.client.chat([], {}, 5)

    def test_no_redirects_or_oversized_responses(self):
        self.client.port = 12345
        for code, data in [(307, b'{}'), (200, b' ' * MAX_RESPONSE + b'{}')]:
            with patch("app.services.ollama.HTTPConnection") as connection:
                response = connection.return_value.getresponse.return_value.__enter__.return_value
                response.status = code
                response.read.side_effect = BytesIO(data).read
                with self.assertRaises(ValueError):
                    self.client._request("/api/status")
                connection.assert_called_once_with(HOST, self.client.port, timeout=3)
                self.assertEqual(connection.return_value.request.call_count, 1)
