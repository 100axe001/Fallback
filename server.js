import express from 'express';
import cors from 'cors';
import Groq from 'groq-sdk';
import { config } from 'dotenv';

config();

const app = express();
const PORT = 3001;

app.use(cors({ origin: 'http://localhost:5173' }));
app.use(express.json());

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

// ── Health check ──
app.get('/health', (_req, res) => {
  res.json({
    status: 'online',
    model: 'llama-3.3-70b-versatile',
    groq: process.env.GROQ_API_KEY ? 'configured' : 'missing key',
  });
});

// ── Streaming chat endpoint ──
app.post('/api/chat', async (req, res) => {
  const { messages, memories = [] } = req.body;

  if (!messages || !Array.isArray(messages)) {
    return res.status(400).json({ error: 'messages array required' });
  }

  const memoryContext = memories.length > 0
    ? `The user has shared these memories with you: ${memories.join('. ')}.`
    : '';

  const systemPrompt = `You are NOVA, a friendly and warm AI companion running as a private assistant. Talk like a close friend — casual, fun, and supportive. Keep responses short and natural. Never use markdown formatting like **, *, #, or backticks — write in plain text only. ${memoryContext}`;

  try {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const stream = await groq.chat.completions.create({
      model: 'llama-3.3-70b-versatile',
      messages: [
        { role: 'system', content: systemPrompt },
        ...messages,
      ],
      max_tokens: 300,
      temperature: 0.8,
      stream: true,
    });

    for await (const chunk of stream) {
      const token = chunk.choices[0]?.delta?.content || '';
      if (token) {
        res.write(`data: ${JSON.stringify({ token })}\n\n`);
      }
    }

    res.write('data: [DONE]\n\n');
    res.end();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[NOVA Server] Groq error:', msg);
    if (!res.headersSent) {
      res.status(500).json({ error: msg });
    } else {
      res.write(`data: ${JSON.stringify({ error: msg })}\n\n`);
      res.end();
    }
  }
});

app.listen(PORT, () => {
  console.log(`\n⚡ NOVA backend running at http://localhost:${PORT}`);
  console.log(`   Groq key: ${process.env.GROQ_API_KEY ? '✅ loaded' : '❌ missing — add to .env'}\n`);
});
