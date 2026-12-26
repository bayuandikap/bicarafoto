// Voice list shared by the UI and the API. Keep this file free of Node imports.

export type VoiceId = "edge:gadis" | "edge:ardi" | "piper";

export type Voice = {
  id: VoiceId;
  label: string;
  desc: string;
  online: boolean;
};

export const VOICES: Voice[] = [
  {
    id: "edge:gadis",
    label: "Gadis",
    desc: "Suara perempuan. Microsoft Edge TTS. Perlu internet.",
    online: true,
  },
  {
    id: "edge:ardi",
    label: "Ardi",
    desc: "Suara laki-laki. Microsoft Edge TTS. Perlu internet.",
    online: true,
  },
  {
    id: "piper",
    label: "Suara offline",
    desc: "id_ID-news_tts. Piper. Tanpa internet.",
    online: false,
  },
];

export const VOICE_IDS = VOICES.map((v) => v.id) as string[];

export function isVoiceId(value: string): value is VoiceId {
  return VOICE_IDS.includes(value);
}

export function voiceLabel(id: string): string {
  return VOICES.find((v) => v.id === id)?.label ?? id;
}

// Limits for user input.
export const LIMITS = {
  titleMax: 80,
  scriptMin: 10,
  scriptMax: 3000,
  photoMaxBytes: 15 * 1024 * 1024,
  photoTypes: ["image/jpeg", "image/png", "image/webp"],
};
