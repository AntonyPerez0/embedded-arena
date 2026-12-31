<!--
Every sentence here must be true of this site's code. Whoever adds analytics, a cookie, a new kind of storage, or another host that
the pages talk to has to change this text first, and TERMS_UPDATED in Terms.tsx with it. When the change matters to people, raise
TERMS_VERSION in src/state/agreement.ts, and everyone is asked again. The journeys "terms" and "privacy" in scripts/e2e.mjs hold
the promises that a test can hold.
-->

{SITE} is a free learning site run by one person, Antony Perez. By using it you agree to these terms. Before your first run of a program here, the site also asks you to accept them. If you don't agree with them, please don't use the site.

<h2 id="rules">Use it lawfully</h2>

{SITE} is for learning to program and to build electronics. Don't use it to:

- attack, damage, overload or break into any computer, device, account, network or website;
- make or spread malware;
- deceive, threaten or harass anyone, or collect passwords or personal details;
- break the law, or someone's copyright or other rights.

Only test security on systems you own or have clear permission to test.

<h2 id="your-code">You are responsible for your code</h2>

You are responsible for the code you write, run or copy, and for what it does, here or anywhere else.

Programs run inside your own browser, on an emulated board. {SITE} has no server that receives or checks them. You are also responsible for a UF2 file that you save here and copy to a real board, and for what that board then does.

<h2 id="hardware">Real hardware</h2>

The Bench is a simulation. A circuit that works or survives here can still fail, get hot or damage parts in real life, and one that fails here can work. Before you build a real circuit:

- check the datasheet of every part;
- disconnect the power before you change the wiring;
- never connect a breadboard to mains voltage;
- get help from someone qualified for anything that can be dangerous.

Don't use code or circuits from the lessons where a failure can hurt someone or damage property, such as in medical, vehicle, aircraft or safety equipment. The lessons on MISRA C, DO-178C, IEC 61508 and similar standards are introductions. Nothing here shows that a product or a person complies with a standard.

<h2 id="warranty">No warranty</h2>

{SITE} is provided as is, without warranty of any kind. Lessons, checks, simulations and explanations can contain mistakes, and the site can change or stop at any time. It isn't professional or engineering advice.

Results and resume lines made here are not a recognized qualification, and nobody verifies them. The site can't promise you a job, and you are responsible for what you claim in an application.

<h2 id="liability">Limits of liability</h2>

As far as the law allows, the author of {SITE} isn't liable for any loss or damage that comes from using the site, from not being able to use it, or from code or circuits that you or other people write, build, run or share. Nothing here limits liability that the law doesn't allow to be limited. If part of these terms doesn't apply where you live, the rest still does.

<h2 id="misuse">Report misuse</h2>

If you see the site used in a way that breaks these rules, or something here that you believe infringes your copyright, please email {EMAIL}. Say what it is and where you found it. Your email is private, unlike a GitHub issue.

For a mistake in a lesson, use ["Report a problem"]({REPO}/issues/new). Those reports are public.

Found a security problem in the site itself? Report it [privately on GitHub]({REPO}/security/advisories/new) or by email to {EMAIL}.

<h2 id="licenses">Licenses</h2>

{SITE}'s own code is under the [MIT license]({REPO}/blob/main/LICENSE). The lessons are not: they are © 2026 Antony Perez, all rights reserved. You are free to learn from them here, and the code you write yourself is yours.

These terms don't take away any rights that the licenses below give you.

{SITE} uses other people's open-source software, which keeps its own licenses:

- The compiler is Clang and LLD from [LLVM](https://llvm.org), changed by [YoWASP](https://yowasp.org) and by this site so that it runs in the browser. It contains [wasi-libc](https://github.com/WebAssembly/wasi-libc), with parts of musl and other libraries.
- Your programs are built with the [pico-sdk](https://github.com/raspberrypi/pico-sdk), [FreeRTOS](https://www.freertos.org), [newlib](https://sourceware.org/newlib/), and libgcc and libstdc++ from [GCC](https://gcc.gnu.org). A UF2 file that you save contains parts of them. If you pass it on, their licenses apply to those parts.
- The emulated Pico runs the boot ROM of the RP2040.
- [Third-party notices](/licenses/third-party-notices.txt) say which parts the site uses, in which version, what was changed, and where to download the complete source of libgcc and libstdc++.
- [Licenses of the npm packages and fonts](/licenses/npm-packages.txt) in the site's pages.
- License texts for the compiler: [LLVM](/licenses/LLVM-LICENSE.txt), [Clang](/licenses/Clang-LICENSE.txt), [LLD](/licenses/LLD-LICENSE.txt), [software by others inside LLVM](/licenses/LLVM-other-notices.txt), [libc++](/licenses/libcxx-LICENSE.txt), [libc++abi](/licenses/libcxxabi-LICENSE.txt), [compiler-rt](/licenses/compiler-rt-LICENSE.txt), [wasi-libc](/licenses/wasi-libc-LICENSE.txt) ([Apache 2.0 with LLVM exceptions](/licenses/wasi-libc-LICENSE-APACHE-LLVM.txt), [Apache 2.0](/licenses/wasi-libc-LICENSE-APACHE.txt), [MIT](/licenses/wasi-libc-LICENSE-MIT.txt)), [musl](/licenses/musl-COPYRIGHT.txt), [musl-fts](/licenses/musl-fts-COPYING.txt) and [cloudlibc](/licenses/cloudlibc-LICENSE.txt).
- License texts for the board support: [pico-sdk](/licenses/pico-sdk-LICENSE.txt), [its printf](/licenses/pico-printf-LICENSE.txt), [FreeRTOS](/licenses/FreeRTOS-LICENSE.txt), [its port to the RP2040](/licenses/FreeRTOS-RP2040-port-LICENSE.txt), [newlib](/licenses/newlib-COPYING.txt) and [libgloss](/licenses/libgloss-COPYING.txt). For libgcc and libstdc++, the [GPL, version 3](/licenses/GPL-3.0.txt), with the [GCC Runtime Library Exception](/licenses/GCC-RUNTIME-LIBRARY-EXCEPTION.txt).
- License texts for the boot ROM: [the ROM](/licenses/RP2040-bootrom-LICENSE.txt), and for its [floating-point routines](/licenses/mufplib-LICENSE.txt) the [GPL, version 2](/licenses/GPL-2.0.txt).

Raspberry Pi, Microsoft, Excel, Word, PowerPoint, Arm, FreeRTOS, MISRA and the other product and company names here are trademarks of their owners. {SITE} is an independent project. It isn't affiliated with or endorsed by any of them, or any other organization it mentions.

<h2 id="privacy">Privacy</h2>

No account, no ads, no analytics, no cookies.

**In this browser.** The site saves this in your browser's storage, on your device:

- your progress: the steps, projects and Office tasks you finished, the hints you opened, and your drill history;
- your programs and circuits, your choices in Sprint, and what you typed into the spreadsheet of the Office page;
- the text of a job ad that you pasted on the Career page;
- your settings;
- whether you accepted these terms, which version, and when.

The site's own files and the compiler are kept in the browser's cache, so they work offline. Clearing the browser's data for this site deletes all of it. You can also empty the job ad's field to delete that text alone.

**Files you hand in.** Excel, Word and PowerPoint files are read inside your browser. They are never uploaded, and they are not kept: only which tasks they passed is saved. An answer that you write in the interview practice is not kept either.

**What you choose to share.** The progress file that you can export on the Profile page holds the same progress, the pasted job ad included, but not your answer to these terms. Anyone who has the file can read it, so be careful whom you give it to.

**Hosting.** The site is hosted on GitHub Pages and delivered through Cloudflare. As with any website, these services receive your IP address and your browser's name and version when it loads a page, and use them to deliver and protect the site: see [GitHub's privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) and [Cloudflare's privacy statement](https://www.cloudflare.com/privacypolicy/).

**Report a problem.** This link opens a new issue on GitHub. The site fills nothing in. What you submit there is public.

**Email.** If you email {EMAIL}, the author receives your address and what you write. Cloudflare forwards the message to the author's inbox: see [Cloudflare's privacy statement](https://www.cloudflare.com/privacypolicy/). What you send is used only to answer you and deal with your report. The legal basis is the author's legitimate interest in running the site safely and answering people. Emails are deleted within 12 months after the matter is closed, unless the law or an ongoing dispute requires keeping them longer. You can ask to see or delete your emails at any time. If you live in the EU, the EEA or the UK, you can also complain to your data protection authority.

**Other sites.** The links to the other Arena sites, and all other links that leave this site, lead to sites with their own terms and privacy rules.

{SITE} isn't aimed at children under 13 and doesn't ask for personal details.

Questions about privacy: email {EMAIL}.

<h2 id="changes">Changes to these terms</h2>

These terms can change. Changes apply from the "Last updated" date at the top, not to anything before it. The laws of the State of California, United States, apply to these terms, except where consumer protection laws of the place you live must apply instead.
