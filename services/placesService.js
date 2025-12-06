const axios = require('axios');
const fs = require('fs').promises;
const path = require('path');
require('dotenv').config();
const stateManager = require('./stateManager');

// Get API keys from environment (comma-separated or single key)
function getApiKeys() {
  const keysEnv = process.env.GOOGLE_PLACES_API_KEY || process.env.GOOGLE_PLACES_API_KEYS;
  if (!keysEnv) {
    return [];
  }
  
  // Support both single key and comma-separated multiple keys
  return keysEnv.split(',').map(key => key.trim()).filter(key => key.length > 0);
}

const BASE_URL = 'https://places.googleapis.com/v1/places:searchText';
const RESULTS_DIR = path.join(__dirname, '..', 'results');

// Ensure results directory exists
async function ensureResultsDir() {
  try {
    await fs.access(RESULTS_DIR);
  } catch {
    await fs.mkdir(RESULTS_DIR, { recursive: true });
  }
}

// Generate filename from query
function generateFileName(query) {
  // Remove special characters and replace spaces with underscores
  const sanitized = query
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').split('T')[0];
  return `${sanitized}_${timestamp}.json`;
}

async function searchPlaces(query, apiKeys) {
  const allResults = [];
  let nextPageToken = null;
  let pageCount = 0;
  const maxPages = 20; // Limit to prevent infinite loops
  let currentApiKey = null;
  let textSearchCount = 0;

  try {
    // Get active API key
    currentApiKey = await stateManager.getActiveApiKey(apiKeys);
    console.log(`  Using API key: ${currentApiKey.substring(0, 10)}...`);

    do {
      // Check if current API key is still valid, switch if needed
      const activeKey = await stateManager.getActiveApiKey(apiKeys);
      if (activeKey !== currentApiKey) {
        console.log(`  🔄 Switching to new API key: ${activeKey.substring(0, 10)}...`);
        currentApiKey = activeKey;
      }

      console.log(`  Searching page ${pageCount + 1}...`);
      
      // New Places API (New) uses POST requests
      const requestBody = {
        textQuery: query,
        maxResultCount: 20
      };
      
      // Add pageToken if we have one
      if (nextPageToken) {
        requestBody.pageToken = nextPageToken;
      }

      // Field mask for Places API (New) - using only basic fields available in searchText response
      const fieldMask = 'places.id,places.displayName,places.formattedAddress,places.location,places.rating,places.userRatingCount,places.types,places.businessStatus,nextPageToken';

      let response;
      try {
        response = await axios.post(
          BASE_URL,
          requestBody,
          {
            headers: {
              'Content-Type': 'application/json',
              'X-Goog-Api-Key': currentApiKey,
              'X-Goog-FieldMask': fieldMask
            }
          }
        );
      } catch (apiError) {
        // If API key fails, try switching to next key
        if (apiError.response && (apiError.response.status === 403 || apiError.response.status === 429)) {
          console.log(`  ⚠️  API key failed, trying next key...`);
          const nextKey = await stateManager.getActiveApiKey(apiKeys.filter(k => k !== currentApiKey));
          if (nextKey && nextKey !== currentApiKey) {
            currentApiKey = nextKey;
            console.log(`  🔄 Switched to: ${currentApiKey.substring(0, 10)}...`);
            // Retry with new key
            response = await axios.post(
              BASE_URL,
              requestBody,
              {
                headers: {
                  'Content-Type': 'application/json',
                  'X-Goog-Api-Key': currentApiKey,
                  'X-Goog-FieldMask': fieldMask
                }
              }
            );
          } else {
            throw apiError;
          }
        } else {
          throw apiError;
        }
      }
      
      if (response.data && response.data.places) {
        const places = response.data.places;
        if (places.length > 0) {
          allResults.push(...places);
          console.log(`  Found ${places.length} results on page ${pageCount + 1}`);
        }
        
        nextPageToken = response.data.nextPageToken;
        pageCount++;
        textSearchCount++;
        
        // Record API usage after each successful call
        await stateManager.recordApiUsage(currentApiKey, 1, 0);
        
        // If no next page token, we're done
        if (!nextPageToken) {
          break;
        }
        
        // Wait a bit before requesting next page (Google requires this)
        await new Promise(resolve => setTimeout(resolve, 2000));
      } else {
        console.warn('  No places found in response');
        break;
      }
      
    } while (nextPageToken && pageCount < maxPages);

    return { results: allResults, apiKey: currentApiKey, textSearchCount };
  } catch (error) {
    if (error.response) {
      const errorData = error.response.data;
      console.error('Full error response:', JSON.stringify(errorData, null, 2));
      if (errorData.error) {
        const errorMsg = errorData.error.message || JSON.stringify(errorData.error);
        throw new Error(`API Error: ${errorMsg}`);
      }
      throw new Error(`HTTP Error: ${error.response.status} - ${error.response.statusText}`);
    }
    throw error;
  }
}

async function getPlaceDetails(placeId, apiKey) {
  try {
    const url = `https://places.googleapis.com/v1/places/${placeId}`;
    const response = await axios.get(url, {
      headers: {
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'id,displayName,formattedAddress,location,rating,userRatingCount,nationalPhoneNumber,internationalPhoneNumber,websiteUri,types,businessStatus,currentOpeningHours'
      }
    });
    
    if (response.data) {
      return response.data;
    }
    return null;
  } catch (error) {
    console.error(`  Error fetching details for place ${placeId}:`, error.message);
    return null;
  }
}

async function enrichResultsWithDetails(results, apiKeys) {
  console.log('  Enriching results with detailed information...');
  const enrichedResults = [];
  let currentApiKey = await stateManager.getActiveApiKey(apiKeys);
  let placeDetailsCount = 0;
  
  for (let i = 0; i < results.length; i++) {
    const result = results[i];
    const placeName = result.displayName?.text || result.displayName || 'Unknown';
    
    if ((i + 1) % 10 === 0 || i === results.length - 1) {
      console.log(`  Processing ${i + 1}/${results.length}: ${placeName}`);
    }
    
    // Check and switch API key if needed
    const activeKey = await stateManager.getActiveApiKey(apiKeys);
    if (activeKey !== currentApiKey) {
      console.log(`  🔄 Switching API key for details: ${activeKey.substring(0, 10)}...`);
      currentApiKey = activeKey;
    }
    
    // Get place ID from the result (new API uses full resource name like "places/ChIJ...")
    let placeId = result.id;
    // Extract just the ID part if it's a full resource name
    if (placeId && placeId.startsWith('places/')) {
      placeId = placeId.replace('places/', '');
    }
    
    // Fetch additional details if needed (some info might already be in search results)
    let details = null;
    if (placeId) {
      try {
        details = await getPlaceDetails(placeId, currentApiKey);
        placeDetailsCount++;
        // Record API usage after each successful call
        await stateManager.recordApiUsage(currentApiKey, 0, 1);
      } catch (error) {
        // If API key fails, try switching
        if (error.response && (error.response.status === 403 || error.response.status === 429)) {
          const nextKey = await stateManager.getActiveApiKey(apiKeys.filter(k => k !== currentApiKey));
          if (nextKey && nextKey !== currentApiKey) {
            currentApiKey = nextKey;
            details = await getPlaceDetails(placeId, currentApiKey);
            placeDetailsCount++;
            await stateManager.recordApiUsage(currentApiKey, 0, 1);
          }
        }
      }
    }
    
    // Extract name properly
    const name = result.displayName?.text || result.displayName || details?.displayName?.text || details?.displayName || 'Unknown';
    
    // Extract phone number
    const phone = result.nationalPhoneNumber || result.internationalPhoneNumber || details?.nationalPhoneNumber || details?.internationalPhoneNumber || null;
    
    const enrichedResult = {
      place_id: placeId,
      id: placeId,
      name: name,
      address: result.formattedAddress || details?.formattedAddress,
      location: result.location || details?.location,
      rating: result.rating || details?.rating,
      user_ratings_total: result.userRatingCount || details?.userRatingCount,
      phone: phone,
      website: result.websiteUri || details?.websiteUri,
      types: result.types || details?.types,
      business_status: result.businessStatus || details?.businessStatus,
      opening_hours: result.currentOpeningHours || details?.currentOpeningHours
    };
    
    enrichedResults.push(enrichedResult);
    
    // Small delay to avoid rate limiting
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  
  return { results: enrichedResults, placeDetailsCount };
}

async function saveResults(query, results) {
  await ensureResultsDir();
  
  const filename = generateFileName(query);
  const outputPath = path.join(RESULTS_DIR, filename);
  
  const data = {
    search_query: query,
    search_date: new Date().toISOString(),
    total_results: results.length,
    results: results
  };
  
  await fs.writeFile(outputPath, JSON.stringify(data, null, 2), 'utf8');
  console.log(`  ✅ Results saved to ${filename}`);
  console.log(`  📊 Total businesses found: ${results.length}`);
  
  return {
    filename,
    file_path: outputPath
  };
}

async function searchAndSavePlaces(query) {
  const apiKeys = getApiKeys();
  
  if (apiKeys.length === 0) {
    throw new Error('GOOGLE_PLACES_API_KEY or GOOGLE_PLACES_API_KEYS is not set in environment variables');
  }

  // Check if any API key is available (cost below threshold)
  const hasAvailable = await stateManager.hasAvailableApiKey(apiKeys);
  if (!hasAvailable) {
    const status = await stateManager.getApiKeysStatus(apiKeys);
    throw new Error(
      `All API keys have reached cost threshold ($${stateManager.COST_THRESHOLD}). ` +
      `No available API keys. Status: ${status.available}/${status.total} available. ` +
      `Please reset API keys or add new ones.`
    );
  }

  console.log(`\n🔍 Searching for: "${query}"`);
  console.log(`  Available API keys: ${apiKeys.length}`);
  
  // Step 1: Search for places
  const searchData = await searchPlaces(query, apiKeys);
  const searchResults = searchData.results;
  
  if (searchResults.length === 0) {
    console.log('  No results found.');
    // Still save empty result
    const fileInfo = await saveResults(query, []);
    return {
      query,
      filename: fileInfo.filename,
      file_path: fileInfo.file_path,
      total_results: 0,
      search_date: new Date().toISOString(),
      api_key_used: searchData.apiKey?.substring(0, 10) + '...',
      text_search_requests: searchData.textSearchCount,
      place_details_requests: 0
    };
  }
  
  console.log(`  ✅ Found ${searchResults.length} total results from search`);
  
  // Step 2: Enrich with detailed information
  const enrichData = await enrichResultsWithDetails(searchResults, apiKeys);
  const enrichedResults = enrichData.results;
  
  // Step 3: Save to file
  const fileInfo = await saveResults(query, enrichedResults);
  
  // Get current state for the API key used
  const keyState = await stateManager.getApiKeyState(searchData.apiKey);
  
  return {
    query,
    filename: fileInfo.filename,
    file_path: fileInfo.file_path,
    total_results: enrichedResults.length,
    search_date: new Date().toISOString(),
    api_key_used: searchData.apiKey?.substring(0, 10) + '...',
    text_search_requests: searchData.textSearchCount,
    place_details_requests: enrichData.placeDetailsCount,
    api_key_cost: keyState.cost.toFixed(2),
    api_key_remaining_quota: (200 - keyState.cost).toFixed(2)
  };
}

// Get all result files
async function getAllResultFiles() {
  try {
    await ensureResultsDir();
    const files = await fs.readdir(RESULTS_DIR);
    
    // Filter only JSON files and sort by modification time (newest first)
    const jsonFiles = files.filter(file => file.endsWith('.json'));
    
    const filesWithDetails = await Promise.all(
      jsonFiles.map(async (file) => {
        const filePath = path.join(RESULTS_DIR, file);
        const stats = await fs.stat(filePath);
        
        return {
          filename: file,
          size: stats.size,
          created: stats.birthtime.toISOString(),
          modified: stats.mtime.toISOString()
        };
      })
    );
    
    // Sort by modified date (newest first)
    filesWithDetails.sort((a, b) => new Date(b.modified) - new Date(a.modified));
    
    return filesWithDetails;
  } catch (error) {
    console.error('Error reading results directory:', error);
    return [];
  }
}

// Check if a query has a result file
async function hasResultFile(query) {
  try {
    await ensureResultsDir();
    const files = await fs.readdir(RESULTS_DIR);
    
    // Generate sanitized query name (same as generateFileName but without date)
    const sanitized = query
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '');
    
    // Check if any file starts with the sanitized query name
    const jsonFiles = files.filter(file => file.endsWith('.json'));
    return jsonFiles.some(file => file.startsWith(sanitized + '_'));
  } catch (error) {
    console.error('Error checking result file:', error);
    return false;
  }
}

// Get queries that don't have result files
async function getMissingQueries(queries) {
  if (!Array.isArray(queries) || queries.length === 0) {
    return [];
  }
  
  const missingQueries = [];
  const existingQueries = [];
  
  for (const query of queries) {
    if (typeof query !== 'string' || query.trim().length === 0) {
      continue;
    }
    
    const trimmedQuery = query.trim();
    const hasFile = await hasResultFile(trimmedQuery);
    
    if (!hasFile) {
      missingQueries.push(trimmedQuery);
    } else {
      existingQueries.push(trimmedQuery);
    }
  }
  
  return {
    missing: missingQueries,
    existing: existingQueries,
    total: queries.length,
    missing_count: missingQueries.length,
    existing_count: existingQueries.length
  };
}

module.exports = {
  searchAndSavePlaces,
  searchPlaces,
  getPlaceDetails,
  enrichResultsWithDetails,
  saveResults,
  getApiKeys,
  getAllResultFiles,
  hasResultFile,
  getMissingQueries
};

