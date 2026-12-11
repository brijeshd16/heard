# heard

[![test and deploy](https://github.com/brijeshd16/heard/actions/workflows/pages.yml/badge.svg)](https://github.com/brijeshd16/heard/actions/workflows/pages.yml)
[![Open the app](https://img.shields.io/badge/open-the%20app-d6b97c)](https://brijeshd16.github.io/heard/)
[![Runs on the device](https://img.shields.io/badge/speech-on%20the%20device-2ea44f)](https://brijeshd16.github.io/heard/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Talk to remember. Ask to recall.

heard is a voice memory for your phone. You record a thought, a call summary or a promise you made, and later you ask a question in plain words: "what did I promise Marc", "ideas from last week", "when is the dentist". It answers from what you actually said and shows the exact moment, so you can tap and hear it in your own voice.

**Open it:** https://brijeshd16.github.io/heard/ and add it to your home screen.

![Recording, the timeline and an answer with its sources](docs/screens.png)

## Why another memory app

There are plenty of apps that record and summarise. The ones I tried had two problems. They send everything to a server, and when they answer they sound sure even when they're filling gaps.

heard does it the other way round:

- **Your recordings stay on your phone.** Audio and transcripts live in the browser's storage on the device. Speech is turned into text on the phone itself with Whisper, so nothing leaves it unless you choose a service in Settings.
- **Every answer has receipts.** Each sentence of an answer must point at a recording, and every number in it must appear in what you said. If the model writes "45,000 euros" and you said 40,000, that sentence is marked and you're told why. This is the same check as [figcheck](https://github.com/brijeshd16/figcheck), built into the app.
- **Search works without any AI.** With answers switched off, heard still finds the moments that match your question and plays them. It also understands "yesterday", "last week", "on Monday" and "in November".

## How it works

1. **Record** with the big button, import a voice memo, or type a note.
2. **Transcription** runs in a background worker with [transformers.js](https://github.com/huggingface/transformers.js) and Whisper (tiny, base or small). The model downloads once, about 80 MB for base, and the browser keeps it. You can switch to any OpenAI compatible transcription API (OpenAI, Groq) with your own key instead.
3. **Search** splits each transcript into timestamped segments and ranks them with BM25, filtered by any time phrase in the question.
4. **Answers** are optional. The best matching moments go to the model you pick (any OpenAI compatible API, or Claude) with instructions to cite them. The reply is then checked sentence by sentence before you see it.

## Privacy

- There is no heard server. The app is static files on GitHub Pages.
- With the defaults (on-device transcription, search only) nothing you record ever leaves the phone.
- If you add an API key, it is stored in the browser on that phone and only sent to the service you entered. Audio goes to your transcription service, and only the few matching passages go to your answer model, never the whole archive.
- Clearing the browser's data deletes your memories. Use **Settings > Export everything** (JSON) or **Export Markdown** now and then.

## Known limits

- On iPhone, recording stops if you lock the screen or switch apps. Keep heard open while you talk.
- Whisper sometimes spells names its own way ("Mark" for "Marc"), and keyword search will then miss them. Searching for another word from the same note still finds it.
- Older phones take a while to transcribe long recordings on the device. The tiny model or an API key helps.

## Development

```
npm install
npm run dev      # http://localhost:5173
npm test
npm run build
```

Plain TypeScript and Vite, no framework. The interesting parts are small:

| file | what it does |
| --- | --- |
| `src/search.ts` | BM25 over transcript segments |
| `src/when.ts` | reads "yesterday", "last week" and similar from a question |
| `src/receipts.ts` | checks an answer against the passages it cites |
| `src/whisper.worker.ts` | on-device transcription |
| `src/db.ts` | IndexedDB storage, export and import |

## License

MIT
