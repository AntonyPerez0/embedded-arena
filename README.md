# Embedded Arena

Learn embedded and real-time C and C++ on a realistic simulated electronics bench, in your browser.

Real Clang, compiled to WebAssembly, builds your code into real Cortex-M0+ firmware. An emulated Raspberry Pi Pico runs it, instruction by instruction, inside a circuit that you wire yourself.

```bash
npm install
npm run dev
```

Node 22.18 or newer. [What it is](docs/SPEC.md), [curriculum](docs/CURRICULUM.md), [how it is built](docs/ARCHITECTURE.md).

## Terms and licenses

The rules for using the site and its privacy information are on its page `/terms/`, "Terms and privacy". The text is in [`src/pages/terms.md`](src/pages/terms.md). To report a security problem, see [SECURITY.md](SECURITY.md).

The code is under the [MIT license](LICENSE). The lessons in `content/` are © 2026 Antony Perez, all rights reserved. The software by others that the site hands out, with its versions, licenses and source code, is listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
