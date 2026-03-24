import React, { useState, useEffect, useRef, useCallback, ChangeEvent, KeyboardEvent } from 'react';
import '../styles/NovaTheme.css';

interface Message {
  role: 'user' | 'assistant';
  content: string;
}

interface Memory {
  id: string;
  text: string;
  timestamp: string;
}

export function NovaInterface() {
  const [time, setTime] = useState('');
  const [date, setDate] = useState('');
  const [inputValue, setInputValue] = useState('');
  const [displayMessages, setDisplayMessages] = useState<{ role: 'user' | 'assistant'; text: string }[]>([
    { role: 'assistant', text: 'SYSTEM: NOVA core online. Groq AI engine active.' }
  ]);
  const [chatHistory, setChatHistory] = useState<Message[]>([]);
  const [generating, setGenerating] = useState(false);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [backendOnline, setBackendOnline] = useState(false);

  const [memories, setMemories] = useState<Memory[]>([]);
  const [newMemory, setNewMemory] = useState('');

  const rightPanelRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<any>(null);
  const isSpeakingRef = useRef(false);
  const isProcessingRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const SILENCE_DELAY = 1500;

  // ── 1. Check backend health ──
  useEffect(() => {
    const checkBackend = async () => {
      try {
        const res = await fetch('/health', { signal: AbortSignal.timeout(3000) });
        if (res.ok) {
          setBackendOnline(true);
          setDisplayMessages([{ role: 'assistant', text: 'SYSTEM: NOVA core online. Groq AI engine active. Type or speak your command.' }]);
        } else {
          setDisplayMessages([{ role: 'assistant', text: 'SYSTEM: Backend offline. Run: npm run server' }]);
        }
      } catch {
        setDisplayMessages([{ role: 'assistant', text: 'SYSTEM: Backend not found. Make sure npm run dev is running.' }]);
      }
    };
    checkBackend();
  }, []);

  // ── 2. Clock ──
  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      setTime(now.toLocaleTimeString('en-IN', { hour12: false }));
      setDate(now.toDateString());
    };
    const timer = setInterval(updateClock, 1000);
    updateClock();
    return () => clearInterval(timer);
  }, []);

  // ── Auto scroll ──
  useEffect(() => {
    if (rightPanelRef.current) {
      rightPanelRef.current.scrollTop = rightPanelRef.current.scrollHeight;
    }
  }, [displayMessages]);

  // ── Memory System ──
  useEffect(() => {
    const stored = localStorage.getItem('nova_memories');
    if (stored) setMemories(JSON.parse(stored));
  }, []);

  const saveMemories = (updated: Memory[]) => {
    localStorage.setItem('nova_memories', JSON.stringify(updated));
  };

  const addMemory = useCallback((textToSave?: string) => {
    const text = (typeof textToSave === 'string' ? textToSave : newMemory).trim();
    if (!text) return;
    const mem: Memory = {
      id: Date.now().toString(),
      text,
      timestamp: new Date().toLocaleString('en-IN'),
    };
    setMemories((prev: typeof memories) => {
      const updated = [mem, ...prev].slice(0, 50);
      saveMemories(updated);
      return updated;
    });
    setNewMemory('');
  }, [newMemory]);

  const deleteMemory = useCallback((id: string) => {
    setMemories((prev: typeof memories) => {
      const updated = prev.filter((m: typeof prev[0]) => m.id !== id);
      saveMemories(updated);
      return updated;
    });
  }, []);

  const clearAllMemories = useCallback(() => {
    localStorage.removeItem('nova_memories');
    setMemories([]);
  }, []);

  // ── Speech utilities ──
  const cleanForSpeech = (text: string) =>
    text.replace(/\*\*(.*?)\*\*/g, '$1').replace(/\*(.*?)\*/g, '$1')
      .replace(/`(.*?)`/g, '$1').replace(/#{1,6}\s/g, '').replace(/\n/g, ' ').trim();

  const stopMic = useCallback(() => {
    if (recognitionRef.current) { try { recognitionRef.current.stop(); } catch { } }
    if (silenceTimerRef.current) { clearTimeout(silenceTimerRef.current); silenceTimerRef.current = null; }
  }, []);

  const resumeMic = useCallback(() => {
    if (listening && recognitionRef.current && !isSpeakingRef.current) {
      setTimeout(() => {
        if (listening) try { recognitionRef.current.start(); } catch { }
      }, 800);
    }
  }, [listening]);

  const speakText = useCallback((text: string) => {
    if (!window.speechSynthesis) { resumeMic(); return; }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(cleanForSpeech(text));
    utterance.onstart = () => { setSpeaking(true); isSpeakingRef.current = true; stopMic(); };
    utterance.onend = () => {
      setSpeaking(false);
      isSpeakingRef.current = false;
      isProcessingRef.current = false;
      resumeMic();
    };
    window.speechSynthesis.speak(utterance);
  }, [stopMic, resumeMic]);

  // ── 🧠 Groq streaming chat ──
  const sendToNova = useCallback(async (text: string) => {
    if (!backendOnline) {
      setDisplayMessages((prev: typeof displayMessages) => [...prev, {
        role: 'assistant',
        text: 'ERROR: Backend not running. Start it with: npm run dev'
      }]);
      return;
    }

    setGenerating(true);
    isProcessingRef.current = true;
    abortRef.current = new AbortController();

    const newUserMsg: Message = { role: 'user', content: text };
    const updatedHistory = [...chatHistory, newUserMsg];
    setChatHistory(updatedHistory);

    setDisplayMessages((prev: typeof displayMessages) => [...prev,
    { role: 'user', text },
    { role: 'assistant', text: '' }
    ]);

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: abortRef.current.signal,
        body: JSON.stringify({
          messages: updatedHistory,
          memories: memories.map((m: typeof memories[0]) => m.text),
        }),
      });

      if (!res.ok) {
        throw new Error(`Server error: ${res.status}`);
      }

      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let accumulated = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value, { stream: true });
        const lines = chunk.split('\n');

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const data = line.slice(6).trim();
          if (data === '[DONE]') break;

          try {
            const parsed = JSON.parse(data);
            if (parsed.error) throw new Error(parsed.error);
            if (parsed.token) {
              accumulated += parsed.token;
              setDisplayMessages((prev: typeof displayMessages) => {
                const updated = [...prev];
                updated[updated.length - 1] = { role: 'assistant', text: accumulated };
                return updated;
              });
            }
          } catch (parseErr) {
            // skip malformed lines
          }
        }
      }

      // Save assistant reply to chat history
      setChatHistory((prev: typeof chatHistory) => [...prev, { role: 'assistant', content: accumulated }]);
      speakText(accumulated);

    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      const msg = err instanceof Error ? err.message : String(err);
      setDisplayMessages((prev: typeof displayMessages) => {
        const updated = [...prev];
        updated[updated.length - 1] = { role: 'assistant', text: `ERROR: ${msg}` };
        return updated;
      });
      isProcessingRef.current = false;
      resumeMic();
    } finally {
      setGenerating(false);
      abortRef.current = null;
    }
  }, [backendOnline, chatHistory, memories, speakText, resumeMic]);

  // ── Command processor ──
  const processCommand = useCallback(async (text: string) => {
    const lower = text.toLowerCase().trim();
    if (!lower) return;
    setInputValue('');

    if (lower.startsWith('remember ')) {
      const memText = text.replace(/remember /i, '').trim();
      addMemory(memText);
      const msg = `Got it. I'll remember: "${memText}"`;
      setDisplayMessages((prev: typeof displayMessages) => [...prev,
      { role: 'user', text },
      { role: 'assistant', text: `⚡ SYSTEM: ${msg}` }
      ]);
      speakText(msg);
    } else if (lower === 'clear' || lower === 'clear chat') {
      setChatHistory([]);
      setDisplayMessages([{ role: 'assistant', text: 'SYSTEM: Chat cleared.' }]);
    } else {
      await sendToNova(text);
    }
  }, [sendToNova, speakText, addMemory]);

  // ── Voice recognition ──
  const startListening = useCallback(() => {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      setDisplayMessages((prev: typeof displayMessages) => [...prev, { role: 'assistant', text: 'ERROR: Browser does not support voice input. Use Chrome.' }]);
      return;
    }

    const recognition = new SR();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-US';

    recognition.onresult = (event: any) => {
      if (isSpeakingRef.current || isProcessingRef.current) return;
      let finalText = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        if (event.results[i].isFinal) finalText += event.results[i][0].transcript;
      }
      if (finalText) {
        if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
        silenceTimerRef.current = setTimeout(() => processCommand(finalText.trim()), SILENCE_DELAY);
      }
    };

    recognition.onend = () => {
      if (listening && !isSpeakingRef.current && !isProcessingRef.current) {
        try { recognition.start(); } catch { }
      }
    };

    recognition.onerror = (event: any) => {
      if (event.error !== 'no-speech') console.warn('[NOVA] Speech error:', event.error);
    };

    recognitionRef.current = recognition;
    setListening(true);
    try { recognition.start(); } catch { }
  }, [processCommand, listening]);

  const stopListening = useCallback(() => {
    setListening(false);
    stopMic();
  }, [stopMic]);

  const toggleListening = () => listening ? stopListening() : startListening();

  function getStatus() {
    if (!backendOnline) return '⚠️ BACKEND OFFLINE';
    if (speaking) return '🔊 SPEAKING...';
    if (generating) return '⚙️ PROCESSING...';
    if (listening) return '🎙️ LISTENING...';
    return 'SECURE LINK: ACTIVE';
  }

  function getStatusColor() {
    if (!backendOnline) return '#ff3333';
    if (speaking) return '#00ff88';
    if (listening) return '#ff3cac';
    return '#00eaff';
  }

  return (
    <div className="nova-container">

      {/* ── Top Bar ── */}
      <div className="top-left">
        NOVA INTERFACE v3.0
        <span style={{ color: '#00ff88', marginLeft: '15px', fontSize: '0.75rem', border: '1px solid #00ff8844', padding: '2px 8px', borderRadius: '4px' }}>
          [CORE: GROQ ⚡]
        </span>
      </div>
      <div className="top-center">{time}</div>
      <div className="date-display">{date}</div>
      <div className="top-right" style={{ color: getStatusColor() }}>
        {getStatus()}
      </div>

      {/* ── Center Orb ── */}
      <div className="orb-ring" />
      <div className="glow-circle" style={{
        boxShadow: speaking
          ? '0 0 60px #00ff88'
          : generating
            ? '0 0 60px #ffaa00'
            : listening
              ? '0 0 60px #ff3cac'
              : backendOnline
                ? '0 0 50px #00eaff'
                : '0 0 30px #ff3333'
      }} />

      {/* ── Left Panel: Memory Core ── */}
      <div className="nova-panel left-panel">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexShrink: 0 }}>
          <h3 className="memory-title">🧠 MEMORY CORE</h3>
          {memories.length > 0 && (
            <button onClick={clearAllMemories} className="memory-clear-btn">CLEAR ALL</button>
          )}
        </div>

        <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
          <input
            value={newMemory}
            onChange={(e: ChangeEvent<HTMLInputElement>) => setNewMemory(e.target.value)}
            onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => e.key === 'Enter' && addMemory()}
            placeholder="Store memory..."
            className="memory-input"
          />
          <button onClick={() => addMemory()} className="memory-add-btn">+</button>
        </div>

        <p className="memory-tip">Say "remember [thing]" or type above</p>

        {memories.length === 0 && (
          <div className="memory-empty">No memories stored yet.<br />NOVA will remember what matters.</div>
        )}

        {memories.map((mem: typeof memories[0]) => (
          <div key={mem.id} className="memory-card">
            <div className="memory-card-text">{mem.text}</div>
            <div className="memory-card-footer">
              <span className="memory-card-time">{mem.timestamp}</span>
              <button onClick={() => deleteMemory(mem.id)} className="memory-delete-btn">✕</button>
            </div>
          </div>
        ))}
      </div>

      {/* ── Right Panel: System Log ── */}
      <div
        className={`right-panel ${listening ? 'listening' : ''} ${speaking ? 'speaking' : ''}`}
        ref={rightPanelRef}
      >
        <h3>SYSTEM LOG</h3>

        {displayMessages.map((msg, idx) => (
          <div
            key={idx}
            className={
              msg.role === 'user' ? 'user-message'
                : msg.text.startsWith('SYSTEM:') || msg.text.startsWith('⚡') ? 'system-message'
                  : 'ai-message'
            }
          >
            {msg.role === 'user' ? `> ${msg.text}` : msg.text}
          </div>
        ))}

        {generating && (
          <div className="ai-message" style={{ opacity: 0.5 }}>▋</div>
        )}
      </div>

      {/* ── Command Center ── */}
      <div className="command-center">
        <div className="input-row">
          <textarea
            className="command-input"
            placeholder={backendOnline ? 'ENTER COMMAND...' : 'BACKEND OFFLINE — run npm run dev'}
            value={inputValue}
            onChange={e => setInputValue(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                processCommand(inputValue);
              }
            }}
            disabled={generating}
          />
          <button
            className={`mic-btn ${listening ? 'mic-active' : ''}`}
            onClick={toggleListening}
            title={listening ? 'Stop listening' : 'Start voice input'}
          >
            {listening ? '🔴' : '🎙️'}
          </button>
        </div>
      </div>

    </div>
  );
}
