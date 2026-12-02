<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Maya — AI Voice Assistant

Maya is a voice-first React + TypeScript assistant for web and Android. It supports Gemini Live voice, HTTP provider fallback, phone and accessibility actions, local skills, memory, and runtime self-modification.

## Vision

- Make everyday computer interaction more conversational
- Turn natural-language requests into useful actions
- Keep assistant workflows modular and easy to extend
- Experiment with practical AI features before production hardening

## Current status

This repository is an early-stage project foundation. The public codebase is intentionally kept lightweight while the assistant architecture and feature direction continue to evolve.

## Roadmap

- Define the core assistant runtime and interaction model
- Add provider-agnostic model and tool interfaces
- Introduce structured task execution and safety checks
- Document local setup and supported workflows
- Add tests for assistant responses and automation behavior

## Run locally

Prerequisites: Node.js 18+.

1. Install dependencies: `npm install`
2. Copy `.env.example` to `.env`.
3. Set `GEMINI_API_KEY`, or configure the key from the Settings UI.
4. Start the app: `npm run dev`

The development server listens on `0.0.0.0:3000`.

## Commands

- `npm run dev` - Start the Vite development server
- `npm run lint` - Run the TypeScript type check
- `npm test` - Run the Vitest suite
- `npm run build` - Create a production build
- `npm run clean` - Remove `dist/` on Windows, macOS, and Linux
- `npm run preview` - Preview the production build

## Environment

- `GEMINI_API_KEY` - Gemini API key
- `VITE_GOOGLE_MAPS_API_KEY` - Optional Google Maps API key

The key can also be stored locally through Maya's Settings UI under `maya_gemini_api_key`.

## Contributing

Ideas, issues, and focused improvements are welcome. Before opening a pull request, please describe the user problem, the proposed behavior, and how the change was tested.

## License

No license has been declared yet. Until a license is added, all rights remain with the repository owner.

---

Built by [Badshah](https://github.com/amanchoudhary7724-svg) as part of a practical AI-assistant portfolio.