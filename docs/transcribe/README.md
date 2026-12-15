# Transcribe

A one-page site that turns voice notes, calls and videos into timestamped text, like the `[00:00:00 - 00:00:02] ...` transcripts made with Whisper `small`.

- Whisper runs inside the visitor's browser through [Transformers.js](https://github.com/huggingface/transformers.js). There is no server, no API key and no cost, and audio never leaves the visitor's device.
- Quality: Fast (`whisper-tiny`, about 40 MB), Balanced (`whisper-base`, about 80 MB) or Best (`whisper-small`, about 250 MB). The model downloads once and is cached by the browser.
- Spoken language can be detected or chosen, and the output can be translated to English.
- Results: copy, download as `.txt` in the same format as the existing transcripts, or as `.srt` subtitles.
- Uses the graphics card through WebGPU where the browser offers one, and falls back to the processor.

## Put it online with GitHub Pages

1. Open the repository's **Settings → Pages**.
2. Under **Build and deployment**, pick **Deploy from a branch**, branch `main`, folder `/docs`, and save.
3. After a minute the page is at `https://aryanseth009.github.io/RemoteRonin/transcribe/`.

Any static host works too (Netlify, Cloudflare Pages, Vercel): upload this folder as it is. It must be served over `https://` or `localhost`; opening `index.html` straight from disk does not work because browsers block module workers on `file://`.

## Run it locally

```sh
cd docs
python3 -m http.server 8000
# open http://localhost:8000/transcribe/
```
