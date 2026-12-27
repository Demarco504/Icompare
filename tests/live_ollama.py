"""Opt-in synthetic PDF checks on the installed Mac runtime. No pulls or saved PDFs."""

import asyncio
import resource
from time import perf_counter
from unittest.mock import patch

from app.services.ollama import MODEL, ollama
from tests.pdf_samples import declarations, make_pdf, manual_regression, wrapped_policy
from tests.test_extraction import post_files


async def run():
    original_chat = ollama.chat

    def measured(*args, **kwargs):
        reply = original_chat(*args, **kwargs)
        rate = reply["eval_count"] * 1e9 / reply["eval_duration"]
        print(f'  Load {reply["load_duration"]/1e9:.2f}s, '
              f'input {reply["prompt_eval_count"]} tokens, '
              f'output {reply["eval_count"]} tokens at {rate:.1f} tokens/s')
        return reply

    longer = make_pdf(*(
        f"Part {i}\n" + "\n".join(
            f"Record {i}.{n} describes the information on file for the named insured."
            for n in range(15)
        ) + f"\nYou must notify the insurer within 24 hours of incident {i}."
        for i in range(1, 9)
    ))
    samples = [("declarations", declarations(), "within 48 hours"),
               ("wrapped", wrapped_policy(), "within 48 hours"),
               ("manual", manual_regression(), "12-hour waiting period"),
               ("eight-pages", longer, "within 24 hours")]
    with patch.object(ollama, "chat", measured):
        for name, pdf, expected in samples:
            files = [(name + ".pdf", pdf)]
            start = perf_counter()
            _, _, baseline = await post_files(files)
            baseline_time = perf_counter() - start
            start = perf_counter()
            status, headers, result = await post_files(files, ai_review=True, timeout=120)
            elapsed = perf_counter() - start
            assert status == 200 and headers[b"cache-control"] == b"no-store"
            doc = result["documents"][0]
            review = doc.pop("ai_review")
            assert result == baseline, "AI changed extraction"
            assert review["status"] == "complete", review["status"]
            assert ollama._request("/api/status")["cloud"]["disabled"] is True
            models = ollama._request("/api/ps")["models"]
            model = next(m for m in models if m["name"] == MODEL)
            quotes = []
            for highlight in review["highlights"]:
                assert highlight["sources"]
                for source in highlight["sources"]:
                    page = doc["pages"][source["page_number"] - 1]
                    assert page["text"].startswith(source["quote"], source["offset"])
                    quotes.append(source["quote"])
            print(f'{name}: {elapsed:.2f}s (rules alone {baseline_time*1000:.1f}ms), '
                  f'{len(review["highlights"])} selections, '
                  f'{model["size"]/2**30:.2f} GiB loaded, '
                  f'{model["size_vram"]/2**30:.2f} GiB on GPU')
            assert expected in " ".join(quotes), f"Missed target clause in {name}"
    # macOS reports ru_maxrss in bytes. This process includes the test harness.
    print(f"FastAPI test process peak RSS: {resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/2**20:.1f} MiB")
    print("Passed: local-only Ollama, structured responses, evidence and unchanged extraction")


if __name__ == "__main__":
    try:
        asyncio.run(run())
    finally:
        ollama.stop()
