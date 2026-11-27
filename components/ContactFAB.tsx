"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Phone, MessageCircle, Send, X, Mic, Volume2, VolumeX } from "lucide-react";

const PHONE_NUMBER = "+919199666246";
const WHATSAPP_NUMBER = "919199666246";
const WHATSAPP_MESSAGE = "Hi, I'd like to know more about Hopewell Hospital.";

type ChatMessage = { role: "user" | "assistant"; content: string };
type LanguageCode = "en" | "hi";

// speechLang is the BCP-47 tag the browser's speech-recognition engine
// expects — distinct from the `language` field sent to the chatbot API.
const LANGUAGES: { code: LanguageCode; label: string; speechLang: string }[] = [
  { code: "en", label: "EN", speechLang: "en-IN" },
  { code: "hi", label: "हिं", speechLang: "hi-IN" },
];

// Tappable shortcuts for common questions, shown above the input — tapping
// one sends its `query` through the normal chat flow exactly as if the
// visitor had typed and submitted it themselves, so it still gets a real
// Gemini-backed answer rather than a canned one.
const CHIPS: Record<LanguageCode, { label: string; query: string }[]> = {
  en: [
    { label: "Doctors", query: "Can you show me the list of doctors?" },
    { label: "Services", query: "What services do you offer?" },
    { label: "Book Appointment", query: "How do I book an appointment?" },
    { label: "Health Packages", query: "What health checkup packages do you have?" },
    { label: "Contact Us", query: "How can I contact the hospital?" },
  ],
  hi: [
    { label: "डॉक्टर", query: "डॉक्टरों की सूची दिखाएं।" },
    { label: "सेवाएं", query: "आप कौन सी सेवाएं प्रदान करते हैं?" },
    { label: "अपॉइंटमेंट बुक करें", query: "मैं अपॉइंटमेंट कैसे बुक करूं?" },
    { label: "हेल्थ पैकेज", query: "आपके पास कौन से हेल्थ चेकअप पैकेज हैं?" },
    { label: "संपर्क करें", query: "मैं हॉस्पिटल से कैसे संपर्क करूं?" },
  ],
};

const UI_TEXT: Record<LanguageCode, {
  title: string;
  subtitle: string;
  placeholder: string;
  listening: string;
  typing: string;
  greeting: string;
  // Spoken aloud once, the first time the chat opens — shorter and more
  // natural for voice than the fuller on-screen `greeting` text.
  spokenGreeting: string;
  muteSpeech: string;
  unmuteSpeech: string;
}> = {
  en: {
    title: "Hopewell Assistant",
    subtitle: "Ask about services & doctors",
    placeholder: "Type your question…",
    listening: "Listening…",
    typing: "Typing…",
    greeting: "Hi! I'm the Hopewell Hospital assistant. Could you share your name and phone number so our team can assist you better? You're also welcome to just ask me about our services, doctors, or how to book an appointment.",
    spokenGreeting: "Welcome to Hopewell Hospital. Please share your name and number to help us assist you better.",
    muteSpeech: "Mute spoken replies",
    unmuteSpeech: "Unmute spoken replies",
  },
  hi: {
    title: "होपवेल सहायक",
    subtitle: "सेवाओं और डॉक्टरों के बारे में पूछें",
    placeholder: "अपना सवाल लिखें…",
    listening: "सुन रहे हैं…",
    typing: "लिख रहे हैं…",
    greeting: "नमस्ते! मैं होपवेल हॉस्पिटल का सहायक हूँ। कृपया अपना नाम और फ़ोन नंबर बताएं ताकि हमारी टीम आपकी बेहतर सहायता कर सके। आप हमारी सेवाओं, डॉक्टरों या अपॉइंटमेंट बुक करने के बारे में भी सीधे पूछ सकते हैं।",
    spokenGreeting: "होपवेल हॉस्पिटल में आपका स्वागत है। बेहतर सहायता के लिए कृपया अपना नाम और नंबर बताएं।",
    muteSpeech: "बोलकर जवाब देना बंद करें",
    unmuteSpeech: "बोलकर जवाब देना शुरू करें",
  },
};

// Vendor-prefixed in most browsers that support it at all (Chrome/Edge/
// Safari); unsupported entirely in Firefox, so the mic button only
// renders once this is confirmed present on the client.
function getSpeechRecognition(): any {
  if (typeof window === "undefined") return null;
  return (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition ?? null;
}

// Browser speech synthesis reads a long digit run as a quantity — e.g.
// "+91 91996 66246" comes out as some number of lakhs and thousands —
// instead of a phone number. Spacing every digit out forces it to read
// each one individually instead. Only digit runs of phone-number length
// (10+ digits) are touched, so ordinary numbers in a reply (bed counts,
// percentages, "24x7", pin codes) are still read naturally.
// Auto-detects Hindi vs English from the message itself (Devanagari script
// vs Latin) so the reply — and the voice it's spoken in — follows what the
// visitor actually said, instead of requiring them to flip the EN/हिं
// toggle before speaking. This only recognises Hindi written in Devanagari;
// Hindi spoken while the recognizer is set to English still transcribes as
// Romanized/English text, which is a limitation of the browser's speech
// recognition itself, not of this detection step.
function detectLanguage(text: string): LanguageCode {
  return /[ऀ-ॿ]/.test(text) ? "hi" : "en";
}

// Best-effort guess for the very first voice message of a session, before
// there's any transcript yet for detectLanguage to read — see the comment
// on the `language` state for why this guess matters. Never runs during
// SSR (no `navigator`), only once the chat panel mounts client-side.
function guessInitialLanguage(): LanguageCode {
  return typeof navigator !== "undefined" && navigator.language?.toLowerCase().startsWith("hi") ? "hi" : "en";
}

function makeNumbersSpeakable(text: string): string {
  return text.replace(/\+?\d[\d\s-]{6,}\d/g, (match) => {
    const digitCount = (match.match(/\d/g) || []).length;
    if (digitCount < 10) return match;
    const hasPlus = match.trimStart().startsWith("+");
    const digits = match.replace(/\D/g, "");
    return (hasPlus ? "+ " : "") + digits.split("").join(" ");
  });
}

// A reply mentions in-site paths as plain text, e.g. "at /services/
// orthopaedics" — read verbatim that comes out as "slash services slash
// orthopaedics". Dropping the slashes lets it just say the words.
function makeLinksSpeakable(text: string): string {
  return text.replace(/\/[a-z0-9-]+(?:\/[a-z0-9-]+)*/gi, (match) => match.split("/").filter(Boolean).join(" "));
}

// iOS Safari has a long-standing bug where a single long
// SpeechSynthesisUtterance silently drops most of its text and plays only
// scattered fragments — most noticeable on real hardware, not in
// simulators. Breaking the reply into short, sentence-sized chunks and
// queuing each as its own utterance works around it: the Web Speech API
// plays consecutive speak() calls back to back on its own, and short
// utterances don't trigger the bug the way one long one does.
function splitIntoSpeechChunks(text: string): string[] {
  const sentences = text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?।])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const chunks: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    if (current && (current + " " + sentence).length > 180) {
      chunks.push(current);
      current = sentence;
    } else {
      current = current ? `${current} ${sentence}` : sentence;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function WhatsAppIcon() {
  return (
    <svg viewBox="0 0 32 32" width="24" height="24" fill="currentColor" aria-hidden="true">
      <path d="M16.004 3C9.377 3 4 8.373 4 15c0 2.31.652 4.47 1.782 6.307L4 29l7.86-1.746A11.94 11.94 0 0 0 16.004 27C22.63 27 28 21.627 28 15S22.63 3 16.004 3Zm6.98 16.984c-.297.836-1.47 1.53-2.41 1.727-.64.135-1.474.243-4.29-.92-3.6-1.49-5.916-5.14-6.096-5.377-.173-.238-1.457-1.94-1.457-3.7 0-1.76.92-2.623 1.246-2.984.297-.328.65-.41.867-.41.217 0 .434.002.624.012.2.01.468-.076.732.559.297.712.98 2.472 1.067 2.652.087.18.145.393.029.63-.116.238-.174.386-.348.594-.174.207-.365.463-.522.622-.174.176-.355.367-.153.72.203.352.902 1.487 1.938 2.409 1.332 1.186 2.454 1.552 2.807 1.727.352.174.557.145.762-.09.203-.234.87-1.017 1.102-1.365.232-.348.464-.29.782-.174.319.116 2.02.951 2.367 1.125.348.174.58.26.667.406.087.145.087.842-.21 1.677Z" />
    </svg>
  );
}

export default function ContactFAB() {
  const pathname = usePathname();
  const [chatOpen, setChatOpen] = useState(false);
  const [language, setLanguage] = useState<LanguageCode>(guessInitialLanguage);
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    { role: "assistant", content: UI_TEXT[guessInitialLanguage()].greeting },
  ]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [listening, setListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [ttsSupported, setTtsSupported] = useState(false);
  const [speechEnabled, setSpeechEnabled] = useState(true);
  // Measured, not assumed: see the effect below for why this can't be a
  // `vh`/`dvh` CSS calc.
  const [panelMaxHeight, setPanelMaxHeight] = useState<number | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<any>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  // Tracks whether the text currently in the input box came from dictation
  // (vs. the visitor typing) so a reply is only read aloud when the
  // question that prompted it was actually asked by voice.
  const lastInputWasVoiceRef = useRef(false);
  // Once the backend confirms this conversation has already produced a CRM
  // lead (visitor shared name + phone), stop telling it to look again —
  // the full history keeps getting resent every turn and would otherwise
  // re-extract the same pair and push a duplicate lead each time.
  const leadCapturedRef = useRef(false);
  // Speaks the welcome/ask-for-details greeting once, the first time the
  // chat is opened — not on every subsequent open/close toggle.
  const greetingSpokenRef = useRef(false);
  // Populated from speechSynthesis.getVoices(), which starts empty and
  // fills in asynchronously (via the voiceschanged event) — reading it
  // too early, before any voices have loaded, is how `speak()` ends up
  // with nothing to pick from.
  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const t = UI_TEXT[language];

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, chatOpen]);

  // The chat panel pops up `bottom-full` above the fixed FAB stack, so the
  // room available for it is "distance from the top of that stack up to
  // the top of the screen". CSS `vh`/`dvh` keep proving unreliable for
  // this across real devices — `vh` is the viewport as if a mobile
  // browser's address bar were hidden (not the space actually visible
  // while it's shown), and `dvh` still came up short on an Android Chrome
  // variant with on-screen navigation, apparently not fully accounted for
  // either. Measuring the actual rendered position of the fixed-positioned
  // wrapper sidesteps both: `getBoundingClientRect()` reflects reality
  // regardless of how any given browser's chrome affects viewport units.
  useEffect(() => {
    if (!chatOpen) return;
    function updateMaxHeight() {
      if (!wrapperRef.current) return;
      const wrapperTop = wrapperRef.current.getBoundingClientRect().top;
      // 12px = the panel's own mb-3 gap above the FAB stack; 16px = a
      // small margin so the header never sits flush against the very top
      // of the screen.
      const available = wrapperTop - 12 - 16;
      setPanelMaxHeight(Math.max(200, Math.min(480, available)));
    }
    updateMaxHeight();
    const vv = window.visualViewport;
    vv?.addEventListener("resize", updateMaxHeight);
    window.addEventListener("resize", updateMaxHeight);
    return () => {
      vv?.removeEventListener("resize", updateMaxHeight);
      window.removeEventListener("resize", updateMaxHeight);
    };
  }, [chatOpen]);

  useEffect(() => {
    setSpeechSupported(!!getSpeechRecognition());
    const hasTts = typeof window !== "undefined" && "speechSynthesis" in window;
    setTtsSupported(hasTts);
    if (hasTts) {
      const loadVoices = () => {
        voicesRef.current = window.speechSynthesis.getVoices();
      };
      loadVoices();
      window.speechSynthesis.addEventListener("voiceschanged", loadVoices);
      return () => {
        recognitionRef.current?.stop();
        window.speechSynthesis.removeEventListener("voiceschanged", loadVoices);
        window.speechSynthesis.cancel();
      };
    }
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

  // Stop any reply still being read aloud once the chat is closed or
  // spoken replies are muted mid-utterance.
  useEffect(() => {
    if ((!chatOpen || !speechEnabled) && ttsSupported) window.speechSynthesis.cancel();
  }, [chatOpen, speechEnabled, ttsSupported]);

  if (pathname?.startsWith("/admin")) return null;

  function speak(text: string, langCode: LanguageCode) {
    if (!ttsSupported || !speechEnabled) return;
    window.speechSynthesis.cancel();
    const preferredLang = LANGUAGES.find((l) => l.code === langCode)?.speechLang ?? "en-IN";
    // Many phones don't have the exact "en-IN"/"hi-IN" regional voice pack
    // installed — only a plain "en-US" or whatever the device's own
    // language is set to. Both iOS Safari and Android Chrome stay
    // completely silent (no error) if utterance.lang names a locale with
    // no installed voice, so pick the closest real match instead of
    // assuming the exact tag exists.
    const voices = voicesRef.current.length ? voicesRef.current : window.speechSynthesis.getVoices();
    const voice =
      voices.find((v) => v.lang === preferredLang) ??
      voices.find((v) => v.lang.toLowerCase().startsWith(langCode)) ??
      undefined;
    const resolvedLang = voice?.lang ?? preferredLang;
    const cleaned = makeLinksSpeakable(makeNumbersSpeakable(text));
    for (const chunk of splitIntoSpeechChunks(cleaned)) {
      const utterance = new SpeechSynthesisUtterance(chunk);
      utterance.lang = resolvedLang;
      if (voice) utterance.voice = voice;
      window.speechSynthesis.speak(utterance);
    }
  }

  // Switching language only resets the greeting while the conversation
  // hasn't actually started yet — real history is left alone so a mid-chat
  // switch doesn't erase what the visitor already said.
  function changeLanguage(next: LanguageCode) {
    setLanguage(next);
    setMessages((m) => (m.length === 1 ? [{ role: "assistant", content: UI_TEXT[next].greeting }] : m));
  }

  function toggleListening() {
    const SpeechRecognition = getSpeechRecognition();
    if (!SpeechRecognition) return;
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    // A second voice turn right after the previous reply was read aloud
    // can silently fail to capture any audio on iOS — recognition.start()
    // returns normally, "Listening…" shows, but no result (and no error)
    // ever arrives — because iOS hasn't switched its shared audio session
    // from "playback" (the TTS reply) back to "recording" yet, and a
    // previous recognition instance may not have fully released it either.
    // Cancelling any pending speech, aborting the previous session, and
    // giving iOS a brief moment before asking for the mic again clears
    // that up.
    if (ttsSupported) window.speechSynthesis.cancel();
    recognitionRef.current?.abort();

    setTimeout(() => {
      const recognition = new SpeechRecognition();
      recognition.lang = LANGUAGES.find((l) => l.code === language)?.speechLang ?? "en-IN";
      recognition.interimResults = true;
      recognition.continuous = false;
      // Only show "Listening…" once the engine actually confirms it has
      // started capturing — showing it right on tap (before the delay
      // above resolves) let visitors start speaking before the mic was
      // really live, clipping the start of what they said and garbling
      // the transcript.
      recognition.onstart = () => setListening(true);
      // Local to this listening session (not component state) so `onend`
      // always sees the latest dictated text without a stale-closure risk.
      let finalTranscript = "";
      recognition.onresult = (event: any) => {
        const transcript = Array.from(event.results as any)
          .map((r: any) => r[0].transcript)
          .join("");
        setInput(transcript);
        finalTranscript = transcript;
        lastInputWasVoiceRef.current = true;
      };
      // Speech recognition stops itself once it detects the visitor has
      // finished speaking — send the question automatically at that point
      // instead of making them tap Send after dictating.
      recognition.onend = () => {
        setListening(false);
        if (finalTranscript.trim()) send(finalTranscript);
      };
      recognition.onerror = (event: any) => {
        setListening(false);
        const reason = event?.error;
        if (reason === "not-allowed" || reason === "service-not-allowed") {
          setError("Microphone access was blocked. Please allow microphone permission in your browser and try again.");
        } else if (reason === "no-speech") {
          setError("No speech detected. Please try again.");
        } else if (reason === "audio-capture") {
          setError("No microphone was found on this device.");
        } else if (reason === "network") {
          setError("Voice input needs an internet connection to reach the browser's speech service.");
        } else {
          setError(`Voice input failed (${reason ?? "unknown error"}). Please try again or type your message.`);
        }
      };
      try {
        recognitionRef.current = recognition;
        recognition.start();
      } catch {
        setListening(false);
        setError("Could not start voice input. Please try again.");
      }
    }, 200);
  }

  async function send(overrideText?: string) {
    const text = (overrideText ?? input).trim();
    if (!text || sending) return;
    const askedByVoice = lastInputWasVoiceRef.current;
    lastInputWasVoiceRef.current = false;
    const detectedLanguage = detectLanguage(text);
    if (detectedLanguage !== language) changeLanguage(detectedLanguage);
    setError("");
    setInput("");
    const isGreeting = (m: ChatMessage) => Object.values(UI_TEXT).some((u) => u.greeting === m.content);
    const next = [...messages, { role: "user" as const, content: text }];
    setMessages(next);
    setSending(true);
    try {
      const res = await fetch("/api/chatbot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: next.filter((m) => !isGreeting(m)),
          language: detectedLanguage,
          leadCaptured: leadCapturedRef.current,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Something went wrong");
      setMessages((m) => [...m, { role: "assistant", content: json.reply }]);
      if (json.leadCaptured) leadCapturedRef.current = true;
      if (askedByVoice) speak(json.voiceReply ?? json.reply, detectedLanguage);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setSending(false);
    }
  }

  return (
    <div ref={wrapperRef} className="fixed bottom-6 right-6 z-[100] flex flex-col items-end gap-3">
      {chatOpen && (
        <div
          className="absolute bottom-full right-0 mb-3 flex h-[min(480px,calc(100dvh-250px))] w-[340px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-3xl border border-teal-700 bg-white shadow-2xl"
          style={panelMaxHeight !== null ? { height: panelMaxHeight } : undefined}
        >
          <div className="flex items-center gap-1.5 bg-ink px-3.5 py-3.5 text-white sm:gap-2.5 sm:px-5 sm:py-4">
            <div className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white">
              <img src="/hopewell%20logo2.png" alt="" className="h-6 w-6 object-contain" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-black">{t.title}</div>
              <div className="truncate text-[11px] text-white/50">{t.subtitle}</div>
            </div>
            <div className="flex shrink-0 overflow-hidden rounded-full border border-white/20 text-[11px] font-bold">
              {LANGUAGES.map((l) => (
                <button
                  key={l.code}
                  type="button"
                  onClick={() => changeLanguage(l.code)}
                  aria-pressed={language === l.code}
                  className={`px-2 py-1 transition ${language === l.code ? "bg-white text-ink" : "text-white/60 hover:text-white"}`}
                >
                  {l.label}
                </button>
              ))}
            </div>
            {ttsSupported && (
              <button
                type="button"
                onClick={() => setSpeechEnabled((v) => !v)}
                aria-pressed={speechEnabled}
                aria-label={speechEnabled ? t.muteSpeech : t.unmuteSpeech}
                title={speechEnabled ? t.muteSpeech : t.unmuteSpeech}
                className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-white/60 hover:bg-white/10 hover:text-white sm:h-8 sm:w-8"
              >
                {speechEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
              </button>
            )}
            <button type="button" onClick={() => setChatOpen(false)} aria-label="Close chat" className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-white/60 hover:bg-white/10 hover:text-white sm:h-8 sm:w-8">
              <X size={15} />
            </button>
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            {messages.map((m, i) => (
              <div key={i} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm leading-6 ${
                    m.role === "user" ? "bg-ink text-white" : "bg-slate-100 text-slate-700"
                  }`}
                >
                  {m.content}
                </div>
              </div>
            ))}
            {sending && (
              <div className="flex justify-start">
                <div className="rounded-2xl bg-slate-100 px-4 py-2.5 text-sm text-slate-400">{t.typing}</div>
              </div>
            )}
            {error && <p className="text-center text-xs text-red-500">{error}</p>}
            <div ref={endRef} />
          </div>

          <div className="flex gap-1.5 overflow-x-auto border-t border-slate-100 px-3 py-2 [scrollbar-width:none]">
            {CHIPS[language].map((chip) => (
              <button
                key={chip.label}
                type="button"
                onClick={() => send(chip.query)}
                disabled={sending}
                className="shrink-0 whitespace-nowrap rounded-full border border-teal-600 px-3 py-1 text-xs font-semibold text-teal-700 transition hover:bg-teal-50 disabled:opacity-40"
              >
                {chip.label}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => { e.preventDefault(); send(); }}
            className="flex items-center gap-2 border-t border-slate-200 p-3"
          >
            <input
              value={input}
              onChange={(e) => { setInput(e.target.value); lastInputWasVoiceRef.current = false; }}
              placeholder={listening ? t.listening : t.placeholder}
              className="flex-1 rounded-full border border-slate-200 px-4 py-2.5 text-sm outline-none focus:border-teal-400"
            />
            {speechSupported && (
              <button
                type="button"
                onClick={toggleListening}
                aria-pressed={listening}
                aria-label={listening ? "Stop voice input" : "Start voice input"}
                className={`grid h-10 w-10 shrink-0 place-items-center rounded-full transition ${
                  listening ? "animate-pulse bg-red-500 text-white" : "bg-slate-100 text-slate-500 hover:bg-slate-200"
                }`}
              >
                <Mic size={16} />
              </button>
            )}
            <button
              type="submit"
              disabled={sending || !input.trim()}
              aria-label="Send"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-ink text-white transition disabled:opacity-40"
            >
              <Send size={16} />
            </button>
          </form>
        </div>
      )}

      <a
        href={`https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(WHATSAPP_MESSAGE)}`}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Chat on WhatsApp"
        className="grid h-14 w-14 place-items-center rounded-full bg-[#25D366] text-white shadow-glass transition hover:-translate-y-1 hover:shadow-xl"
      >
        <WhatsAppIcon />
      </a>

      <button
        type="button"
        onClick={() => {
          // iOS Safari and Android Chrome only allow speechSynthesis.speak()
          // to play if it's been "unlocked" by a call made synchronously
          // inside a direct user gesture at least once on the page —
          // otherwise a later speak() from an async callback (like a
          // chatbot reply arriving after a fetch) is silently ignored. This
          // tap opening the chat is that gesture; it's kept separate from
          // the mic button because firing it right before
          // recognition.start() made iOS abort voice input outright
          // (claiming the audio-output session collided with acquiring the
          // microphone for speech recognition).
          //
          // The very first time the chat is opened, speak the welcome
          // greeting itself as that unlocking utterance — a real spoken
          // greeting serves the same "unlock" purpose as a silent one, so
          // there's no need for both. Later opens just do the silent
          // unlock as before, since the greeting only needs saying once.
          if (!chatOpen && ttsSupported) {
            if (!greetingSpokenRef.current && speechEnabled) {
              greetingSpokenRef.current = true;
              speak(UI_TEXT[language].spokenGreeting, language);
            } else {
              const unlock = new SpeechSynthesisUtterance(" ");
              unlock.volume = 0;
              window.speechSynthesis.speak(unlock);
            }
          }
          setChatOpen((v) => !v);
        }}
        aria-label={chatOpen ? "Close chat" : "Open chat"}
        className="grid h-14 w-14 place-items-center rounded-full bg-ink text-white shadow-glass transition hover:-translate-y-1 hover:shadow-xl"
      >
        {chatOpen ? <X size={22} /> : <MessageCircle size={22} />}
      </button>

      <a
        href={`tel:${PHONE_NUMBER}`}
        aria-label="Call Hopewell Hospital"
        className="grid h-14 w-14 place-items-center rounded-full bg-ink text-white shadow-glass transition hover:-translate-y-1 hover:shadow-xl"
      >
        <Phone size={24} />
      </a>
    </div>
  );
}
