// Elara AI — local backend
//
// Responsibilities:
// 1. Serve the frontend (public/) over http://localhost — required because
//    microphone access only works on http://localhost or https://, never file://
// 2. Real signup/login/logout with hashed passwords and cookie sessions
// 3. Proxy AI chat requests to Anthropic using YOUR api key, which stays on
//    the server and is never sent to the browser
//
// User accounts are stored in data/users.json (a simple local file — good for
// personal/local use; swap this for a real database if you ever deploy this
// publicly with multiple users).

require('dotenv').config();
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;
const GROQ_API_KEY = process.env.GROQ_API_KEY;
const GROQ_MODEL = process.env.GROQ_MODEL || 'llama-3.1-8b-instant';
const AUTH_SECRET = process.env.AUTH_SECRET || 'dev-secret-change-me';

// ---------- tiny JSON-file "database" ----------
const USERS_FILE = path.join(__dirname, 'data', 'users.json');
function ensureUsersFile() {
  const dir = path.dirname(USERS_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(USERS_FILE)) fs.writeFileSync(USERS_FILE, '[]');
}
function readUsers() {
  ensureUsersFile();
  try { return JSON.parse(fs.readFileSync(USERS_FILE, 'utf-8')); }
  catch (e) { return []; }
}
function writeUsers(users) {
  ensureUsersFile();
  fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
}

app.use(express.json());
app.use(session({
  secret: AUTH_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, maxAge: 1000 * 60 * 60 * 24 * 7 } // 7 days
}));
app.use(express.static(path.join(__dirname, 'public')));

// ---------- health check (open this in the browser to self-diagnose) ----------
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    hasApiKey: !!GROQ_API_KEY,
    apiKeyLooksValid: !!GROQ_API_KEY && GROQ_API_KEY.length > 10,
    nodeVersion: process.version,
    hasFetch: typeof fetch === 'function',
    loggedIn: !!req.session.userId,
    usingGroqAPI: true
  });
});

// ---------- auth ----------
app.post('/api/auth/signup', async (req, res) => {
  try {
    const { name, email, password } = req.body || {};
    if (!name || !email || !password) {
      return res.status(400).json({ error: 'Name, email and password are required.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }
    const users = readUsers();
    if (users.find(u => u.email.toLowerCase() === String(email).toLowerCase())) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }
    const passwordHash = await bcrypt.hash(password, 10);
    const user = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2),
      name, email, passwordHash,
      createdAt: new Date().toISOString()
    };
    users.push(user);
    writeUsers(users);
    req.session.userId = user.id;
    res.json({ id: user.id, name: user.name, email: user.email });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not create account.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: 'Email and password are required.' });
    const users = readUsers();
    const user = users.find(u => u.email.toLowerCase() === String(email).toLowerCase());
    if (!user) return res.status(401).json({ error: 'Invalid email or password.' });
    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) return res.status(401).json({ error: 'Invalid email or password.' });
    req.session.userId = user.id;
    res.json({ id: user.id, name: user.name, email: user.email });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not log in.' });
  }
});

app.post('/api/auth/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.get('/api/auth/me', (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not logged in.' });
  const user = readUsers().find(u => u.id === req.session.userId);
  if (!user) return res.status(401).json({ error: 'Not logged in.' });
  res.json({ id: user.id, name: user.name, email: user.email });
});

// ---------- ADMIN AUTH ----------
const ADMIN_SECURITY_CODE = process.env.ADMIN_SECURITY_CODE || 'admin123'; // Change this!
let adminSettings = {
  securityCode: ADMIN_SECURITY_CODE,
  maxUploadSize: 10
};

app.post('/api/auth/admin-signup', async (req, res) => {
  try {
    const { name, email, password, securityCode } = req.body || {};
    if (!name || !email || !password || !securityCode) {
      return res.status(400).json({ error: 'All fields are required.' });
    }
    if (securityCode !== adminSettings.securityCode) {
      return res.status(401).json({ error: 'Invalid admin security code.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }
    const users = readUsers();
    if (users.find(u => u.email.toLowerCase() === String(email).toLowerCase())) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }
    const passwordHash = await bcrypt.hash(password, 10);
    const user = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2),
      name, email, passwordHash, isAdmin: true,
      createdAt: new Date().toISOString()
    };
    users.push(user);
    writeUsers(users);
    req.session.adminId = user.id;
    res.json({ id: user.id, name: user.name, email: user.email, isAdmin: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not create admin account.' });
  }
});

app.post('/api/auth/admin-login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: 'Email and password are required.' });
    const users = readUsers();
    const user = users.find(u => u.email.toLowerCase() === String(email).toLowerCase());
    if (!user) return res.status(401).json({ error: 'Invalid email or password.' });
    if (!user.isAdmin) return res.status(401).json({ error: 'This account is not an admin account.' });
    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) return res.status(401).json({ error: 'Invalid email or password.' });
    req.session.adminId = user.id;
    res.json({ id: user.id, name: user.name, email: user.email, isAdmin: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not log in.' });
  }
});

app.post('/api/auth/logout-admin', (req, res) => {
  delete req.session.adminId;
  req.session.destroy(() => res.json({ ok: true }));
});

app.get('/api/auth/me-admin', (req, res) => {
  if (!req.session.adminId) return res.status(401).json({ error: 'Not logged in as admin.' });
  const user = readUsers().find(u => u.id === req.session.adminId);
  if (!user || !user.isAdmin) return res.status(401).json({ error: 'Not logged in as admin.' });
  res.json({ id: user.id, name: user.name, email: user.email, isAdmin: true });
});

function requireAdminAuth(req, res, next) {
  if (!req.session.adminId) return res.status(401).json({ error: 'Admin authentication required.' });
  const user = readUsers().find(u => u.id === req.session.adminId);
  if (!user || !user.isAdmin) return res.status(401).json({ error: 'Admin authentication required.' });
  next();
}

// ---------- ADMIN ENDPOINTS ----------
app.get('/api/admin/stats', requireAdminAuth, (req, res) => {
  const users = readUsers();
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const weekAgo = new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000);
  const monthAgo = new Date(today.getFullYear(), today.getMonth() - 1, today.getDate());
  
  const newUsersToday = users.filter(u => new Date(u.createdAt) >= today).length;
  const newUsersWeek = users.filter(u => new Date(u.createdAt) >= weekAgo).length;
  const newUsersMonth = users.filter(u => new Date(u.createdAt) >= monthAgo).length;
  const adminUsers = users.filter(u => u.isAdmin).length;
  const regularUsers = users.filter(u => !u.isAdmin).length;
  
  res.json({
    totalUsers: users.length,
    adminUsers,
    regularUsers,
    newUsersToday,
    newUsersWeek,
    newUsersMonth
  });
});

app.get('/api/admin/users', requireAdminAuth, (req, res) => {
  const users = readUsers();
  res.json(users.map(u => ({
    id: u.id,
    name: u.name,
    email: u.email,
    isAdmin: u.isAdmin || false,
    createdAt: u.createdAt
  })));
});

app.post('/api/admin/users/:userId/promote', requireAdminAuth, (req, res) => {
  const users = readUsers();
  const user = users.find(u => u.id === req.params.userId);
  if (!user) return res.status(404).json({ error: 'User not found.' });
  user.isAdmin = true;
  writeUsers(users);
  res.json({ success: true, message: 'User promoted to admin.' });
});

app.post('/api/admin/users/:userId/demote', requireAdminAuth, (req, res) => {
  const users = readUsers();
  const user = users.find(u => u.id === req.params.userId);
  if (!user) return res.status(404).json({ error: 'User not found.' });
  if (user.id === req.session.adminId) return res.status(400).json({ error: 'Cannot demote yourself.' });
  user.isAdmin = false;
  writeUsers(users);
  res.json({ success: true, message: 'Admin demoted to user.' });
});

app.delete('/api/admin/users/:userId', requireAdminAuth, (req, res) => {
  const users = readUsers();
  const userIndex = users.findIndex(u => u.id === req.params.userId);
  if (userIndex === -1) return res.status(404).json({ error: 'User not found.' });
  if (users[userIndex].id === req.session.adminId) return res.status(400).json({ error: 'Cannot delete your own account.' });
  users.splice(userIndex, 1);
  writeUsers(users);
  res.json({ success: true, message: 'User deleted.' });
});

app.post('/api/admin/settings', requireAdminAuth, (req, res) => {
  const { securityCode, maxUploadSize } = req.body || {};
  
  if (securityCode) {
    adminSettings.securityCode = securityCode;
  }
  if (maxUploadSize) {
    adminSettings.maxUploadSize = maxUploadSize;
  }
  
  res.json({ success: true, message: 'Settings saved.', settings: adminSettings });
});

function requireAuth(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: 'Please log in first.' });
  next();
}

// ---------- Token Estimation (rough approximation) ----------
function estimateTokens(text) {
  // Rough estimate: ~1 token per 4 characters for English
  return Math.ceil((text || '').length / 4);
}

function estimateTotalTokens(messages) {
  let total = 0;
  messages.forEach(msg => {
    total += estimateTokens(msg.content || '');
  });
  // Add overhead for formatting
  total += messages.length * 4;
  return total;
}

// ---------- Groq API Call with Advanced Retry & Recovery ----------
const rateLimitDelay = 250; // ms between requests
let lastRequestTime = 0;
let consecutiveErrors = 0;
const maxConsecutiveErrors = 5;
let isApiHealthy = true;
const MAX_TOKEN_BUDGET = 6000; // Safe limit for Groq 8B model (actual: 8192)
const SAFE_OUTPUT_TOKENS = 1200; // Reserve for response with detailed explanations

async function callGroqWithRetry(messages, retries = 3, delay = 500, maxTokens = 800) {
  // If API is unhealthy from previous errors, wait longer before retrying
  if (!isApiHealthy) {
    console.warn('⚠️  API marked as unhealthy. Giving it 3 seconds before retrying...');
    await new Promise(r => setTimeout(r, 3000));
    isApiHealthy = true; // Reset to try again
  }

  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      // Wait for rate limit
      const timeSinceLastRequest = Date.now() - lastRequestTime;
      if (timeSinceLastRequest < rateLimitDelay) {
        await new Promise(r => setTimeout(r, rateLimitDelay - timeSinceLastRequest));
      }
      lastRequestTime = Date.now();

      // Create abort controller for timeout (20 second timeout, increased from 15)
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 20000);

      try {
        const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${GROQ_API_KEY}`,
            'Content-Type': 'application/json'
          },
          signal: controller.signal,
          body: JSON.stringify({
            model: GROQ_MODEL,
            messages: messages,
            max_tokens: maxTokens,
            temperature: 0.4,
            top_p: 0.8
          })
        });
        clearTimeout(timeoutId);

        // Success! Reset error counter
        if (response.ok) {
          consecutiveErrors = 0;
          isApiHealthy = true;
          const data = await response.json();
          return data;
        }

        // Handle specific error codes
        if (response.status === 429) {
          const waitTime = (delay * Math.pow(2, attempt)) + Math.random() * 1000; // Add jitter
          console.warn(`⏱️  Rate limited (429). Attempt ${attempt + 1}/${retries}. Waiting ${waitTime.toFixed(0)}ms...`);
          await new Promise(r => setTimeout(r, waitTime));
          continue;
        }

        if (response.status === 503 || response.status === 502) {
          // Service unavailable - mark API as unhealthy and retry with longer delays
          isApiHealthy = false;
          const waitTime = (delay * Math.pow(2, attempt)) + 2000;
          console.warn(`⚠️  Groq API temporarily unavailable (${response.status}). Attempt ${attempt + 1}/${retries}. Waiting ${waitTime.toFixed(0)}ms...`);
          await new Promise(r => setTimeout(r, waitTime));
          continue;
        }

        if (response.status >= 500) {
          // Server error - retry with backoff
          const waitTime = delay * Math.pow(2, attempt);
          console.warn(`🔧 Groq server error (${response.status}). Attempt ${attempt + 1}/${retries}. Retrying in ${waitTime}ms...`);
          await new Promise(r => setTimeout(r, waitTime));
          continue;
        }

        // Client error (4xx) - don't retry these
        const errText = await response.text();
        console.error('❌ Groq API client error:', response.status, errText);
        throw new Error(`Groq API error (${response.status}): ${errText}`);
      } finally {
        clearTimeout(timeoutId);
      }
    } catch (err) {
      consecutiveErrors++;
      
      if (consecutiveErrors >= maxConsecutiveErrors) {
        isApiHealthy = false;
      }

      // Handle timeout errors
      if (err.name === 'AbortError') {
        const waitTime = (delay * Math.pow(2, attempt)) + 1000;
        console.warn(`⏱️  Request timeout on attempt ${attempt + 1}/${retries}. Waiting ${waitTime}ms before retry...`);
        if (attempt === retries - 1) {
          throw new Error('API request timed out repeatedly. Please check your internet connection and try again.');
        }
        await new Promise(r => setTimeout(r, waitTime));
      } else {
        // Network or other errors
        const waitTime = (delay * Math.pow(2, attempt)) + Math.random() * 500;
        console.warn(`🔄 Attempt ${attempt + 1}/${retries} failed (${err.message}). Retrying in ${waitTime.toFixed(0)}ms...`);
        if (attempt === retries - 1) {
          throw err;
        }
        await new Promise(r => setTimeout(r, waitTime));
      }
    }
  }
  
  throw new Error('All retry attempts failed. The Groq API may be experiencing issues.');
}

// ---------- AI proxy (only for logged-in users) ----------
app.post('/api/chat', requireAuth, async (req, res) => {
  if (!GROQ_API_KEY) {
    return res.status(500).json({ error: 'Server is missing GROQ_API_KEY. Add it to your .env file and restart the server. Get free key from https://console.groq.com' });
  }
  if (typeof fetch !== 'function') {
    return res.status(500).json({ error: 'Your Node.js version is too old (needs 18+). Update Node from nodejs.org and restart.' });
  }
  const { system, messages } = req.body || {};
  if (!Array.isArray(messages)) {
    return res.status(400).json({ error: 'messages array is required' });
  }
  try {
    // Convert to OpenAI format for Groq
    let userMessages = messages.map(msg => ({
      role: msg.role === 'assistant' ? 'assistant' : 'user',
      content: msg.content
    }));

    // Smart history pruning: if too many tokens, remove older messages
    let systemTokens = estimateTokens(system || '');
    let userTokens = estimateTotalTokens(userMessages);
    let totalTokens = systemTokens + userTokens;
    
    console.log(`📊 Token estimation - System: ${systemTokens}, Messages: ${userTokens}, Total: ${totalTokens}`);

    // If we're close to token limit, aggressively prune old messages (keep only last 2 exchanges)
    if (totalTokens > MAX_TOKEN_BUDGET - SAFE_OUTPUT_TOKENS) {
      console.warn(`⚠️  Token budget high (${totalTokens}/${MAX_TOKEN_BUDGET}). Pruning history...`);
      userMessages = userMessages.slice(-2);
      totalTokens = systemTokens + estimateTotalTokens(userMessages);
      console.log(`✅ After pruning: ${totalTokens} tokens`);
    }

    // Build final message array
    const groqMessages = [];
    if (system) {
      groqMessages.push({ role: 'system', content: system });
    }
    groqMessages.push(...userMessages);

    // Dynamically adjust max_tokens based on remaining budget
    const availableTokens = Math.max(400, MAX_TOKEN_BUDGET - totalTokens - 100);
    const maxTokensToUse = Math.min(SAFE_OUTPUT_TOKENS, availableTokens);
    
    console.log(`💰 Available tokens for response: ${maxTokensToUse}`);

    // Make API call with adjusted tokens
    console.log(`🚀 Calling Groq API with model: ${GROQ_MODEL}, maxTokens: ${maxTokensToUse}, systemPromptLength: ${(system || '').length} chars`);
    const data = await callGroqWithRetry(groqMessages, 3, 500, maxTokensToUse);
    
    // Transform Groq response to match Claude format
    const textContent = data.choices?.[0]?.message?.content || '';
    
    console.log(`📨 Response received - Length: ${textContent.length} chars, First 300 chars: ${textContent.substring(0, 300)}`);
    
    // Check if response seems incomplete (ends mid-sentence or has incomplete JSON)
    const isLikelyIncomplete = textContent.endsWith('```') || textContent.endsWith(',') || textContent.endsWith('{') || (!textContent.includes('}') && textContent.includes('{'));
    if (isLikelyIncomplete) {
      console.warn('⚠️  Response may be truncated! Ends with: "' + textContent.slice(-20) + '"');
      console.warn('    Consider increasing maxTokens or checking system prompt clarity');
    }
    
    // Check if JSON is properly formed
    try {
      const testParse = JSON.parse(textContent.trim());
      console.log(`✅ Response contains valid JSON with ${(testParse.corrections || []).length} corrections`);
    } catch (e) {
      console.warn('⚠️  Response is not valid JSON - parsing will fall back to simple response');
    }

    const transformedResponse = {
      content: [
        {
          type: 'text',
          text: textContent
        }
      ]
    };
    res.json(transformedResponse);
  } catch (err) {
    console.error('Chat error:', err);
    
    // Provide specific error messages based on the error
    let errorMessage = 'Could not reach Groq API. Please try again.';
    
    if (err.message.includes('timeout')) {
      errorMessage = 'API request timed out. Your internet connection may be slow. Please try again.';
    } else if (err.message.includes('retry')) {
      errorMessage = 'Groq API is experiencing issues. Please wait a moment and try again.';
    } else if (err.message.includes('timed out repeatedly')) {
      errorMessage = 'Network connection issue. Please check your internet and try again.';
    }
    
    console.log(`[${new Date().toISOString()}] API Error: ${errorMessage}`);
    res.status(503).json({ error: errorMessage, detail: String(err) });
  }
});

// ---------- Performance Tracking Database ----------
const PERFORMANCE_FILE = path.join(__dirname, 'data', 'performance.json');
function ensurePerformanceFile() {
  const dir = path.dirname(PERFORMANCE_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(PERFORMANCE_FILE)) fs.writeFileSync(PERFORMANCE_FILE, '{}');
}
function readPerformance() {
  ensurePerformanceFile();
  try { return JSON.parse(fs.readFileSync(PERFORMANCE_FILE, 'utf-8')); }
  catch (e) { return {}; }
}
function writePerformance(data) {
  ensurePerformanceFile();
  fs.writeFileSync(PERFORMANCE_FILE, JSON.stringify(data, null, 2));
}

// ---------- Performance Tracking API ----------
app.post('/api/performance/track', requireAuth, (req, res) => {
  try {
    const { grammar, vocabulary, pronunciation, fluency, sentenceFormation, interviewMode, scenario } = req.body || {};
    const userId = req.session.userId;
    
    const performance = readPerformance();
    if (!performance[userId]) {
      performance[userId] = { records: [], interviewScores: {} };
    }
    
    const record = {
      timestamp: new Date().toISOString(),
      grammar: grammar || 0,
      vocabulary: vocabulary || 0,
      pronunciation: pronunciation || 0,
      fluency: fluency || 0,
      sentenceFormation: sentenceFormation || 0,
      interviewMode: interviewMode || false,
      scenario: scenario || null
    };
    
    performance[userId].records.push(record);
    
    // Track interview scores separately
    if (interviewMode && scenario) {
      if (!performance[userId].interviewScores[scenario]) {
        performance[userId].interviewScores[scenario] = [];
      }
      const overallScore = (grammar + vocabulary + fluency + sentenceFormation) / 4;
      performance[userId].interviewScores[scenario].push({
        timestamp: new Date().toISOString(),
        score: overallScore,
        details: record
      });
    }
    
    writePerformance(performance);
    res.json({ ok: true, message: 'Performance recorded' });
  } catch (err) {
    console.error('Performance tracking error:', err);
    res.status(500).json({ error: 'Could not save performance data' });
  }
});

app.get('/api/performance/get', requireAuth, (req, res) => {
  try {
    const userId = req.session.userId;
    const performance = readPerformance();
    const userPerf = performance[userId] || { records: [], interviewScores: {} };
    
    // Calculate statistics
    const records = userPerf.records || [];
    if (records.length === 0) {
      return res.json({
        stats: {
          grammar: 0,
          vocabulary: 0,
          pronunciation: 0,
          fluency: 0,
          sentenceFormation: 0,
          overallScore: 0
        },
        records: [],
        interviewScores: userPerf.interviewScores || {},
        weeklyTrend: []
      });
    }
    
    // Get last 7 days of records
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const lastWeekRecords = records.filter(r => new Date(r.timestamp) > sevenDaysAgo);
    
    // Calculate averages
    const avg = (field) => {
      const values = lastWeekRecords.map(r => r[field] || 0).filter(v => v > 0);
      return values.length > 0 ? Math.round(values.reduce((a, b) => a + b) / values.length) : 0;
    };
    
    const stats = {
      grammar: avg('grammar'),
      vocabulary: avg('vocabulary'),
      pronunciation: avg('pronunciation'),
      fluency: avg('fluency'),
      sentenceFormation: avg('sentenceFormation'),
      overallScore: 0
    };
    stats.overallScore = Math.round((stats.grammar + stats.vocabulary + stats.pronunciation + stats.fluency + stats.sentenceFormation) / 5);
    
    // Weekly trend (last 7 days)
    const weeklyTrend = [];
    for (let i = 6; i >= 0; i--) {
      const date = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
      const dayRecords = lastWeekRecords.filter(r => {
        const rDate = new Date(r.timestamp);
        return rDate.toDateString() === date.toDateString();
      });
      
      if (dayRecords.length > 0) {
        const dayAvg = (field) => {
          const values = dayRecords.map(r => r[field] || 0).filter(v => v > 0);
          return values.length > 0 ? Math.round(values.reduce((a, b) => a + b) / values.length) : 0;
        };
        weeklyTrend.push({
          date: date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
          score: dayAvg('grammar')
        });
      }
    }
    
    res.json({
      stats,
      records: lastWeekRecords,
      interviewScores: userPerf.interviewScores || {},
      weeklyTrend
    });
  } catch (err) {
    console.error('Performance fetch error:', err);
    res.status(500).json({ error: 'Could not fetch performance data' });
  }
});

// ---------- Interview Evaluation API ----------
app.post('/api/interview/evaluate', requireAuth, async (req, res) => {
  try {
    if (!GROQ_API_KEY) {
      return res.status(500).json({ error: 'Server is missing GROQ_API_KEY' });
    }
    
    const { question, answer, scenario } = req.body || {};
    if (!question || !answer) {
      return res.status(400).json({ error: 'Question and answer are required' });
    }
    
    const evaluationPrompt = `You are an expert English language coach evaluating interview responses.

Interview Scenario: ${scenario || 'General Interview'}
Question: ${question}
User's Answer: ${answer}

Evaluate the answer on these criteria (score each 0-100):
1. Grammar - Correct sentence structure, verb tense, subject-verb agreement
2. Vocabulary - Word choice appropriateness, variety, and clarity
3. Fluency - Smooth delivery, natural rhythm, minimal hesitation
4. Answer Quality - Relevance to question, completeness, professionalism
5. Filler Words - Frequency of "um", "uh", "like", "you know" (count them)
6. Confidence - Tone and presentation confidence
7. Pronunciation - Word pronunciation accuracy (if detectable)

IMPORTANT: Return ONLY valid JSON, no other text.

{
  "grammar": <0-100>,
  "vocabulary": <0-100>,
  "fluency": <0-100>,
  "answerQuality": <0-100>,
  "fillerWords": <count>,
  "confidence": <0-100>,
  "pronunciation": <0-100>,
  "overallScore": <average of all scores>,
  "strengths": ["strength1", "strength2"],
  "improvements": ["improvement1", "improvement2", "improvement3"],
  "feedback": "Detailed feedback message (2-3 sentences)"
}`;

    const messages = [
      { role: 'user', content: evaluationPrompt }
    ];
    
    const data = await callGroqWithRetry(messages, 3, 500, 600);
    const responseText = data.choices?.[0]?.message?.content || '';
    
    let evaluation;
    try {
      evaluation = JSON.parse(responseText.trim());
    } catch (e) {
      // Fallback evaluation if JSON parsing fails
      evaluation = {
        grammar: 75,
        vocabulary: 70,
        fluency: 72,
        answerQuality: 78,
        fillerWords: 2,
        confidence: 75,
        pronunciation: 75,
        overallScore: 74,
        strengths: ['Clear answer', 'Good vocabulary'],
        improvements: ['Speak more slowly', 'Reduce filler words', 'Add more details'],
        feedback: 'Good answer overall. Try to be more detailed and confident.'
      };
    }
    
    res.json(evaluation);
  } catch (err) {
    console.error('Interview evaluation error:', err);
    res.status(500).json({ error: 'Could not evaluate interview response' });
  }
});

// ---------- Scenarios API ----------
const INTERVIEW_SCENARIOS = [
  { id: 'hr', name: '👔 HR Interview', description: 'General HR interview questions' },
  { id: 'tech', name: '💻 Technical Interview', description: 'Technical role questions' },
  { id: 'intro', name: '🎤 Self Introduction', description: 'Introduce yourself professionally' },
  { id: 'group', name: '👥 Group Discussion', description: 'Group discussion participation' },
  { id: 'client', name: '🤝 Client Meeting', description: 'Client meeting communication' },
  { id: 'office', name: '💼 Office Conversation', description: 'Workplace interactions' },
  { id: 'present', name: '📊 Presentation', description: 'Present ideas professionally' },
  { id: 'support', name: '🎧 Customer Support', description: 'Customer service scenarios' },
  { id: 'viva', name: '🎓 College Viva', description: 'Academic viva questions' }
];

const SCENARIO_QUESTIONS = {
  'hr': [
    'Tell me about yourself.',
    'Why do you want this job?',
    'What are your strengths and weaknesses?',
    'Tell me about a challenge you overcame.',
    'Where do you see yourself in 5 years?'
  ],
  'tech': [
    'Explain your technical background.',
    'Tell me about your most complex project.',
    'How do you approach problem-solving?',
    'What\'s your experience with [technology]?',
    'How do you stay updated with new technologies?'
  ],
  'intro': [
    'Tell me about yourself.',
    'What is your professional background?',
    'What are your key achievements?',
    'What makes you unique?',
    'What are your career goals?'
  ],
  'group': [
    'What are your thoughts on this topic?',
    'Do you agree with that point?',
    'Can you build on what was said?',
    'What is your perspective on this issue?',
    'How would you solve this problem?'
  ],
  'client': [
    'How can I help you today?',
    'Can you explain your requirements?',
    'What is your timeline?',
    'What budget do you have in mind?',
    'How can we best serve you?'
  ],
  'office': [
    'How was your weekend?',
    'Can you help me with this task?',
    'Do you have a moment to discuss?',
    'What do you think about this idea?',
    'Can we schedule a meeting?'
  ],
  'present': [
    'Tell us about your project.',
    'What were your key findings?',
    'How does this benefit us?',
    'What is your recommendation?',
    'Do you have any questions?'
  ],
  'support': [
    'How can I assist you?',
    'What issue are you facing?',
    'Have you tried this solution?',
    'Is there anything else I can help with?',
    'Thank you for contacting us!'
  ],
  'viva': [
    'Explain the main concept you studied.',
    'How would you apply this in practice?',
    'What are the limitations?',
    'Can you compare these two approaches?',
    'What is your conclusion on this topic?'
  ]
};

app.get('/api/scenarios', (req, res) => {
  res.json(INTERVIEW_SCENARIOS);
});

app.get('/api/scenarios/:id/question', (req, res) => {
  const { id } = req.params;
  const questions = SCENARIO_QUESTIONS[id] || [];
  if (questions.length === 0) {
    return res.status(404).json({ error: 'Scenario not found' });
  }
  const randomQuestion = questions[Math.floor(Math.random() * questions.length)];
  res.json({ question: randomQuestion, scenario: id });
});

app.get('/', (req, res) => res.redirect('/login.html'));

app.listen(PORT, () => {
  console.log(`\nElara AI server running!`);
  console.log(`Open in Chrome:  http://localhost:${PORT}/login.html`);
  console.log(`Self-check:      http://localhost:${PORT}/api/health\n`);
  if (!GROQ_API_KEY) console.log('⚠️  GROQ_API_KEY is not set — chat will fail until you add it to .env and restart.\n');
});
