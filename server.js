const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const rateLimit = require("express-rate-limit");
const { GoogleGenerativeAI } = require("@google/generative-ai");

/**
 * CONFIG
 * Put these in .env (recommended)
 * OFFICIAL_EMAIL=your_chitkara_email
 * GEMINI_API_KEY=your_gemini_key
 */
const OFFICIAL_EMAIL = process.env.OFFICIAL_EMAIL || "YOUR_CHITKARA_EMAIL";
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";

const app = express();

// ---- Security + parsing guardrails ----
app.use(helmet());
app.use(cors({ origin: "*" })); // public accessibility
app.use(express.json({ limit: "20kb" })); // prevent huge payloads

app.use(
  rateLimit({
    windowMs: 60 * 1000,
    limit: 60, // 60 req/min per IP
    standardHeaders: "draft-7",
    legacyHeaders: false
  })
);

// ---- Helpers: consistent responses ----
function ok(res, data) {
  return res.status(200).json({
    is_success: true,
    official_email: OFFICIAL_EMAIL,
    data
  });
}

function fail(res, status, message) {
  return res.status(status).json({
    is_success: false,
    official_email: OFFICIAL_EMAIL,
    message
  });
}

function isPlainObject(x) {
  return x !== null && typeof x === "object" && !Array.isArray(x);
}

function isSafeInteger(n) {
  return typeof n === "number" && Number.isInteger(n) && Number.isSafeInteger(n);
}

function normalizeIntArray(arr) {
  // returns normalized integers array or throws error
  if (!Array.isArray(arr)) throw new Error("Expected an array of integers.");
  if (arr.length === 0) throw new Error("Array must not be empty.");

  const out = [];
  for (const v of arr) {
    if (!isSafeInteger(v)) throw new Error("Array must contain only integers.");
    out.push(v);
  }
  return out;
}

// ---- Math helpers ----
function fibSeries(n) {
  // n is count of terms
  if (n === 0) return [];
  if (n === 1) return [0];
  const res = [0, 1];
  while (res.length < n) {
    const a = res[res.length - 1];
    const b = res[res.length - 2];
    res.push(a + b);
  }
  return res;
}

function isPrime(num) {
  if (num < 2) return false;
  if (num === 2) return true;
  if (num % 2 === 0) return false;
  const limit = Math.floor(Math.sqrt(num));
  for (let i = 3; i <= limit; i += 2) {
    if (num % i === 0) return false;
  }
  return true;
}

function gcd(a, b) {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b !== 0) {
    const t = b;
    b = a % b;
    a = t;
  }
  return a;
}

function lcm2(a, b) {
  // lcm(0, x) = 0
  a = Math.abs(a);
  b = Math.abs(b);
  if (a === 0 || b === 0) return 0;
  return (a / gcd(a, b)) * b;
}

function lcmArray(arr) {
  return arr.reduce((acc, v) => lcm2(acc, v), 1);
}

function hcfArray(arr) {
  return arr.reduce((acc, v) => gcd(acc, v), 0);
}

// ---- AI (Gemini) helper ----
async function geminiSingleWordAnswer(question) {
  if (!GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is not configured on the server.");
  }

  const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);
  const model = genAI.getGenerativeModel({ model: "gemini-1.5-flash" });

  // Force single-word output strongly; still sanitize response.
  const prompt =
    `Answer the following question with EXACTLY ONE WORD only. ` +
    `No punctuation, no explanation, no extra words.\n\nQuestion: ${question}`;

  const result = await model.generateContent(prompt);
  const text = (result?.response?.text?.() || "").trim();

  // sanitize: take first token, keep letters/numbers only
  const firstToken = text.split(/\s+/)[0] || "";
  const cleaned = firstToken.replace(/[^a-zA-Z0-9]/g, "");

  if (!cleaned) {
    // If AI returns weird output, fail safely
    throw new Error("AI did not return a valid single-word answer.");
  }
  return cleaned;
}

// ---- Routes ----

// GET /health
app.get("/health", (req, res) => {
  return res.status(200).json({
    is_success: true,
    official_email: OFFICIAL_EMAIL
  });
});

// POST /bfhl
app.post("/bfhl", async (req, res) => {
  try {
    if (!isPlainObject(req.body)) {
      return fail(res, 400, "Request body must be a JSON object.");
    }

    const allowedKeys = ["fibonacci", "prime", "lcm", "hcf", "AI"];
    const keys = Object.keys(req.body);

    // Must contain exactly one of the allowed keys
    if (keys.length !== 1) {
      return fail(
        res,
        400,
        `Request must contain exactly one key: ${allowedKeys.join(", ")}`
      );
    }

    const key = keys[0];
    if (!allowedKeys.includes(key)) {
      return fail(res, 400, `Invalid key. Allowed keys: ${allowedKeys.join(", ")}`);
    }

    // Logic mapping
    if (key === "fibonacci") {
      const n = req.body.fibonacci;

      if (!isSafeInteger(n)) return fail(res, 422, "fibonacci must be an integer.");
      if (n < 0) return fail(res, 422, "fibonacci must be >= 0.");

      // guardrail: prevent huge responses / timeouts
      if (n > 1000) return fail(res, 422, "fibonacci must be <= 1000.");

      return ok(res, fibSeries(n));
    }

    if (key === "prime") {
      const arr = normalizeIntArray(req.body.prime);

      // optional guardrail: array size limit
      if (arr.length > 5000) return fail(res, 422, "prime array size must be <= 5000.");

      const primes = arr.filter(isPrime);
      return ok(res, primes);
    }

    if (key === "lcm") {
      const arr = normalizeIntArray(req.body.lcm);
      if (arr.length > 5000) return fail(res, 422, "lcm array size must be <= 5000.");

      const value = lcmArray(arr);
      return ok(res, value);
    }

    if (key === "hcf") {
      const arr = normalizeIntArray(req.body.hcf);
      if (arr.length > 5000) return fail(res, 422, "hcf array size must be <= 5000.");

      const value = hcfArray(arr);
      return ok(res, value);
    }

    if (key === "AI") {
      const q = req.body.AI;

      if (typeof q !== "string") return fail(res, 422, "AI must be a string question.");
      const question = q.trim();
      if (!question) return fail(res, 422, "AI question must not be empty.");
      if (question.length > 500) return fail(res, 422, "AI question must be <= 500 chars.");

      const answer = await geminiSingleWordAnswer(question);
      return ok(res, answer);
    }

    // should never reach due to earlier validation
    return fail(res, 500, "Unhandled key.");
  } catch (err) {
    // Don’t crash; return consistent structure
    return fail(res, 500, err?.message || "Internal Server Error");
  }
});

// ---- 404 handler (structure consistency) ----
app.use((req, res) => {
  return fail(res, 404, "Route not found.");
});

// ---- Error handler (last resort) ----
app.use((err, req, res, next) => {
  return fail(res, 500, "Internal Server Error");
});

// ---- Start server ----
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`BFHL API running on port ${PORT}`);
});
