// ════════════════════════════════════════════════════════════
//  services/groqClient.js
//
//  Thin wrapper around Groq's OpenAI-compatible /chat/completions
//  endpoint, used only by the appointment identity-verification
//  feature (controllers/verificationController.js).
//
//  Groq's free tier requires no credit card and doesn't expire —
//  it's just rate-limited (30 req/min, ~1,000 req/day at time of
//  writing), which is plenty for a handful of verification
//  questions per booking.
//
//  SETUP:
//    1. Sign up at https://console.groq.com (email or Google)
//    2. Create a key at https://console.groq.com/keys
//    3. Add to your .env —
//         GROQ_API_KEY=gsk_...
//         GROQ_MODEL=llama-3.3-70b-versatile   (optional, this is the default)
//
//  Never expose GROQ_API_KEY to the frontend — this file only runs
//  on the backend, and the key never leaves this process.
//
//  Exposes the same askClaudeForJSON(systemPrompt, userMessage)
//  function name/shape as the old anthropicClient.js on purpose,
//  so verificationController.js only needs a one-line import swap.
// ════════════════════════════════════════════════════════════

const DEFAULT_MODEL = 'llama-3.3-70b-versatile';

/**
 * Calls Groq with a system prompt + a single user message, and
 * expects (and enforces, via prompting + response_format) a
 * JSON-only reply.
 *
 * @param {string} systemPrompt
 * @param {string} userMessage
 * @returns {Promise<any>} parsed JSON from the model's reply
 */
async function askClaudeForJSON(systemPrompt, userMessage) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GROQ_API_KEY is not set. Add it to backend/.env to enable AI identity verification. ' +
      'Get a free key at https://console.groq.com/keys (no credit card required).'
    );
  }

  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: process.env.GROQ_MODEL || DEFAULT_MODEL,
      max_tokens: 1024,
      // Groq supports OpenAI-style JSON mode on this model — the prompt
      // still needs to ask for JSON explicitly (see the system prompts
      // in verificationController.js), this just makes the API refuse
      // to reply with anything else.
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage },
      ],
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Groq API error (${response.status}): ${errText.slice(0, 300)}`);
  }

  const data = await response.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error('Groq API returned no content.');

  // Defensive cleanup in case the model wraps the reply in ```json fences
  // despite response_format: json_object (rare, but cheap to guard against).
  const cleaned = text.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (e) {
    throw new Error('Groq API did not return valid JSON: ' + cleaned.slice(0, 300));
  }

  // json_object mode always returns an OBJECT at the top level, even when
  // we asked for an array (e.g. the 4 verification questions). Unwrap the
  // common shapes a model might use to hold that array.
  if (!Array.isArray(parsed) && parsed && typeof parsed === 'object') {
    const arrayField = Object.values(parsed).find((v) => Array.isArray(v));
    if (arrayField) return arrayField;
  }

  return parsed;
}

module.exports = { askClaudeForJSON };