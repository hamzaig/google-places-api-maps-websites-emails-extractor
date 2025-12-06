const fs = require('fs').promises;
const path = require('path');

const STATE_FILE = path.join(__dirname, '..', 'api_state.json');
const FREE_QUOTA_LIMIT = 200; // $200 free credit per month per API key
const COST_THRESHOLD = 190; // Stop processing when cost reaches this threshold

// Initialize state file if it doesn't exist
async function initializeState() {
  try {
    await fs.access(STATE_FILE);
  } catch {
    // File doesn't exist, create it with empty structure
    await fs.writeFile(STATE_FILE, JSON.stringify({}, null, 2), 'utf8');
  }
}

// Load state from file
async function loadState() {
  await initializeState();
  try {
    const data = await fs.readFile(STATE_FILE, 'utf8');
    return JSON.parse(data);
  } catch (error) {
    console.error('Error loading state:', error);
    return {};
  }
}

// Save state to file
async function saveState(state) {
  try {
    await fs.writeFile(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch (error) {
    console.error('Error saving state:', error);
    throw error;
  }
}

// Get or initialize API key state
async function getApiKeyState(apiKey) {
  const state = await loadState();
  
  if (!state[apiKey]) {
    state[apiKey] = {
      totalRequests: 0,
      textSearchRequests: 0,
      placeDetailsRequests: 0,
      cost: 0,
      lastUsed: null,
      isActive: true,
      quotaExceeded: false
    };
    await saveState(state);
  }
  
  return state[apiKey];
}

// Calculate cost for API calls
function calculateCost(textSearchCount, placeDetailsCount) {
  // Pricing (first 100,000 requests tier)
  const TEXT_SEARCH_COST_PER_1000 = 32; // $32 per 1000
  const PLACE_DETAILS_COST_PER_1000 = 17; // $17 per 1000
  
  const textSearchCost = (textSearchCount / 1000) * TEXT_SEARCH_COST_PER_1000;
  const placeDetailsCost = (placeDetailsCount / 1000) * PLACE_DETAILS_COST_PER_1000;
  
  return textSearchCost + placeDetailsCost;
}

// Record API usage
async function recordApiUsage(apiKey, textSearchCount = 0, placeDetailsCount = 0) {
  const state = await loadState();
  
  if (!state[apiKey]) {
    state[apiKey] = {
      totalRequests: 0,
      textSearchRequests: 0,
      placeDetailsRequests: 0,
      cost: 0,
      lastUsed: null,
      isActive: true,
      quotaExceeded: false
    };
  }
  
  // Update counts
  state[apiKey].textSearchRequests += textSearchCount;
  state[apiKey].placeDetailsRequests += placeDetailsCount;
  state[apiKey].totalRequests += textSearchCount + placeDetailsCount;
  
  // Calculate and update cost
  const additionalCost = calculateCost(textSearchCount, placeDetailsCount);
  state[apiKey].cost += additionalCost;
  
  // Check if quota exceeded
  if (state[apiKey].cost >= FREE_QUOTA_LIMIT) {
    state[apiKey].quotaExceeded = true;
    state[apiKey].isActive = false;
    console.log(`⚠️  API key quota exceeded: Cost $${state[apiKey].cost.toFixed(2)} >= $${FREE_QUOTA_LIMIT}`);
  }
  
  state[apiKey].lastUsed = new Date().toISOString();
  
  await saveState(state);
  return state[apiKey];
}

// Check if any API key is available (cost below threshold)
async function hasAvailableApiKey(apiKeys) {
  if (!Array.isArray(apiKeys) || apiKeys.length === 0) {
    return false;
  }
  
  const state = await loadState();
  
  for (const apiKey of apiKeys) {
    const keyState = state[apiKey] || {
      totalRequests: 0,
      cost: 0,
      isActive: true,
      quotaExceeded: false
    };
    
    if (!keyState.quotaExceeded && keyState.cost < COST_THRESHOLD) {
      return true;
    }
  }
  
  return false;
}

// Get active API key from list
async function getActiveApiKey(apiKeys) {
  if (!Array.isArray(apiKeys) || apiKeys.length === 0) {
    throw new Error('No API keys provided');
  }
  
  const state = await loadState();
  
  // Find first active API key that hasn't exceeded threshold
  for (const apiKey of apiKeys) {
    const keyState = state[apiKey] || {
      totalRequests: 0,
      cost: 0,
      isActive: true,
      quotaExceeded: false
    };
    
    if (!keyState.quotaExceeded && keyState.cost < COST_THRESHOLD) {
      return apiKey;
    }
  }
  
  // If all keys exceeded threshold, throw error
  throw new Error('All API keys have reached cost threshold. No available API keys.');
}

// Get API keys status summary
async function getApiKeysStatus(apiKeys) {
  if (!Array.isArray(apiKeys) || apiKeys.length === 0) {
    return { available: 0, total: 0, details: [] };
  }
  
  const state = await loadState();
  let availableCount = 0;
  const details = [];
  
  for (const apiKey of apiKeys) {
    const keyState = state[apiKey] || {
      totalRequests: 0,
      cost: 0,
      isActive: true,
      quotaExceeded: false
    };
    
    const isAvailable = !keyState.quotaExceeded && keyState.cost < COST_THRESHOLD;
    if (isAvailable) {
      availableCount++;
    }
    
    details.push({
      apiKey: apiKey.substring(0, 10) + '...',
      cost: keyState.cost,
      threshold: COST_THRESHOLD,
      remaining: COST_THRESHOLD - keyState.cost,
      isAvailable: isAvailable,
      quotaExceeded: keyState.quotaExceeded
    });
  }
  
  return {
    available: availableCount,
    total: apiKeys.length,
    details: details
  };
}

// Get all API keys state
async function getAllApiKeysState() {
  return await loadState();
}

// Reset API key state (for testing or monthly reset)
async function resetApiKeyState(apiKey) {
  const state = await loadState();
  
  if (state[apiKey]) {
    state[apiKey].totalRequests = 0;
    state[apiKey].textSearchRequests = 0;
    state[apiKey].placeDetailsRequests = 0;
    state[apiKey].cost = 0;
    state[apiKey].quotaExceeded = false;
    state[apiKey].isActive = true;
    state[apiKey].lastUsed = null;
    
    await saveState(state);
  }
}

// Reset all API keys state
async function resetAllApiKeysState() {
  const state = await loadState();
  
  for (const apiKey in state) {
    state[apiKey].totalRequests = 0;
    state[apiKey].textSearchRequests = 0;
    state[apiKey].placeDetailsRequests = 0;
    state[apiKey].cost = 0;
    state[apiKey].quotaExceeded = false;
    state[apiKey].isActive = true;
    state[apiKey].lastUsed = null;
  }
  
  await saveState(state);
}

// Manually set API key as active/inactive
async function setApiKeyStatus(apiKey, isActive) {
  const state = await loadState();
  
  if (state[apiKey]) {
    state[apiKey].isActive = isActive;
    await saveState(state);
  }
}

module.exports = {
  getApiKeyState,
  recordApiUsage,
  getActiveApiKey,
  hasAvailableApiKey,
  getApiKeysStatus,
  getAllApiKeysState,
  resetApiKeyState,
  resetAllApiKeysState,
  setApiKeyStatus,
  calculateCost,
  FREE_QUOTA_LIMIT,
  COST_THRESHOLD
};

