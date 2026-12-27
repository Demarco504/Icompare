# Third-party software

The V1 source tree ships no Python environment, external runtime binaries or AI weights. The table records the installed runtime distributions, including transitive dependencies, from their package metadata and license files. Versions match [requirements.txt](../requirements.txt). A separate Python installation provides the standard library and pip.

| Python package | Tested version | Declared license |
| --- | --- | --- |
| [annotated-doc](https://pypi.org/project/annotated-doc/0.0.7/) | 0.0.7 | MIT |
| [annotated-types](https://pypi.org/project/annotated-types/0.8.0/) | 0.8.0 | MIT |
| [anyio](https://pypi.org/project/anyio/4.16.0/) | 4.16.0 | MIT |
| [click](https://pypi.org/project/click/8.5.1/) | 8.5.1 | BSD-3-Clause |
| [fastapi](https://pypi.org/project/fastapi/0.168.4/) | 0.168.4 | MIT |
| [h11](https://pypi.org/project/h11/0.16.0/) | 0.16.0 | MIT |
| [idna](https://pypi.org/project/idna/3.22/) | 3.22 | BSD-3-Clause |
| [opentelemetry-api](https://pypi.org/project/opentelemetry-api/1.46.2/) | 1.46.2 | Apache-2.0 |
| [pydantic](https://pypi.org/project/pydantic/2.14.4/) | 2.14.4 | MIT |
| [pydantic-core](https://pypi.org/project/pydantic-core/2.50.5/) | 2.50.5 | MIT |
| [pypdf](https://pypi.org/project/pypdf/7.4.2/) | 7.4.2 | BSD-3-Clause |
| [python-multipart](https://pypi.org/project/python-multipart/0.0.37/) | 0.0.37 | Apache-2.0 |
| [starlette](https://pypi.org/project/starlette/1.11.2/) | 1.11.2 | BSD-3-Clause |
| [typing-inspection](https://pypi.org/project/typing-inspection/0.4.5/) | 0.4.5 | MIT |
| [typing-extensions](https://pypi.org/project/typing-extensions/4.16.0/) | 4.16.0 | PSF-2.0 |
| [uvicorn](https://pypi.org/project/uvicorn/0.58.0/) | 0.58.0 | BSD-3-Clause |

The app directly uses FastAPI, Pydantic and pypdf. Uvicorn serves the app and python-multipart handles uploads. The remaining packages support that stack. There is no npm dependency tree.

## Separately installed tools

- [Python](https://docs.python.org/3/license.html) runs the backend and the test fixture generators.
- The optional [Ollama runtime](https://github.com/ollama/ollama/blob/main/LICENSE) uses the MIT license. Its own bundled components may carry separate terms.
- [Qwen3 14B](https://huggingface.co/Qwen/Qwen3-14B) and the [Ollama model tag](https://ollama.com/library/qwen3:14b) identify Apache-2.0 as the model license. No model files are in this repository.
- [Node.js](https://github.com/nodejs/node/blob/main/LICENSE) runs the JavaScript and browser tests. Those tests use a separately installed Chrome browser. The application itself runs in the browser without Node.js.

These licenses cover the respective third-party components. They do not license the CyberVibeCheck source. Check the original notice files before redistributing a packaged environment, executable or model.
