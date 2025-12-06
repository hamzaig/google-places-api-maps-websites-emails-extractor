const axios = require('axios');
const fs = require('fs').promises;
const path = require('path');
require('dotenv').config();

const GOOGLE_PLACES_API_KEY = process.env.GOOGLE_PLACES_API_KEY;
const BASE_URL = 'https://places.googleapis.com/v1/places:searchText';

// Search query for plumbers in Lahore
const SEARCH_QUERY = 'plumbers in lahore';
const OUTPUT_FILE = 'plumbers_lahore_results.json';

async function searchPlaces(query, apiKey) {
  const allResults = [];
  let nextPageToken = null;
  let pageCount = 0;
  const maxPages = 20; // Limit to prevent infinite loops

  try {
    do {
      console.log(`Searching page ${pageCount + 1}...`);
      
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

      const response = await axios.post(
        BASE_URL,
        requestBody,
        {
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask': fieldMask
          }
        }
      );
      
      if (response.data && response.data.places) {
        const places = response.data.places;
        if (places.length > 0) {
          allResults.push(...places);
          console.log(`Found ${places.length} results on page ${pageCount + 1}`);
        }
        
        nextPageToken = response.data.nextPageToken;
        pageCount++;
        
        // If no next page token, we're done
        if (!nextPageToken) {
          break;
        }
        
        // Wait a bit before requesting next page (Google requires this)
        await new Promise(resolve => setTimeout(resolve, 2000));
      } else {
        console.warn('No places found in response');
        break;
      }
      
    } while (nextPageToken && pageCount < maxPages);

    return allResults;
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
    console.error(`Error fetching details for place ${placeId}:`, error.message);
    return null;
  }
}

async function enrichResultsWithDetails(results, apiKey) {
  console.log('\nEnriching results with detailed information...');
  const enrichedResults = [];
  
  for (let i = 0; i < results.length; i++) {
    const result = results[i];
    const placeName = result.displayName?.text || result.displayName || 'Unknown';
    console.log(`Processing ${i + 1}/${results.length}: ${placeName}`);
    
    // Get place ID from the result (new API uses full resource name like "places/ChIJ...")
    let placeId = result.id;
    // Extract just the ID part if it's a full resource name
    if (placeId && placeId.startsWith('places/')) {
      placeId = placeId.replace('places/', '');
    }
    
    // Fetch additional details if needed (some info might already be in search results)
    let details = null;
    if (placeId) {
      details = await getPlaceDetails(placeId, apiKey);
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
  
  return enrichedResults;
}

async function saveResults(results) {
  const outputPath = path.join(__dirname, OUTPUT_FILE);
  const data = {
    search_query: SEARCH_QUERY,
    search_date: new Date().toISOString(),
    total_results: results.length,
    results: results
  };
  
  await fs.writeFile(outputPath, JSON.stringify(data, null, 2), 'utf8');
  console.log(`\n✅ Results saved to ${OUTPUT_FILE}`);
  console.log(`📊 Total businesses found: ${results.length}`);
}

async function main() {
  console.log('🔍 Searching for plumbers in Lahore using Google Places API...\n');
  
  if (!GOOGLE_PLACES_API_KEY) {
    console.error('❌ Error: GOOGLE_PLACES_API_KEY is not set in environment variables.');
    console.error('Please create a .env file with your API key.');
    process.exit(1);
  }

  try {
    // Step 1: Search for places
    const searchResults = await searchPlaces(SEARCH_QUERY, GOOGLE_PLACES_API_KEY);
    
    if (searchResults.length === 0) {
      console.log('No results found.');
      return;
    }
    
    console.log(`\n✅ Found ${searchResults.length} total results`);
    
    // Step 2: Enrich with detailed information
    const enrichedResults = await enrichResultsWithDetails(searchResults, GOOGLE_PLACES_API_KEY);
    
    // Step 3: Save to file
    await saveResults(enrichedResults);
    
    // Step 4: Print summary
    console.log('\n📋 Summary:');
    enrichedResults.forEach((result, index) => {
      console.log(`\n${index + 1}. ${result.name}`);
      console.log(`   Address: ${result.address || 'N/A'}`);
      console.log(`   Phone: ${result.phone || 'N/A'}`);
      console.log(`   Rating: ${result.rating || 'N/A'} (${result.user_ratings_total || 0} reviews)`);
      if (result.website) {
        console.log(`   Website: ${result.website}`);
      }
    });
    
  } catch (error) {
    console.error('\n❌ Error:', error.message);
    process.exit(1);
  }
}

main();

