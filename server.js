const express = require('express');
const cors = require('cors');
const fs = require('fs').promises;
const fsSync = require('fs');
const path = require('path');
const multer = require('multer');
const csv = require('csv-parser');
const archiver = require('archiver');
const placesService = require('./services/placesService');
const stateManager = require('./services/stateManager');
const sitemapService = require('./services/sitemapService');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Multer configuration for file uploads
const upload = multer({
  dest: 'uploads/',
  limits: {
    fileSize: 50 * 1024 * 1024 // 50MB limit
  },
  fileFilter: (req, file, cb) => {
    // Accept only CSV files
    if (file.mimetype === 'text/csv' || file.originalname.endsWith('.csv')) {
      cb(null, true);
    } else {
      cb(new Error('Only CSV files are allowed'), false);
    }
  }
});

// Health check endpoint
app.get('/', (req, res) => {
  res.json({
    message: 'Google Places API Server',
    endpoints: {
      search: 'POST /api/search',
      searchMultiple: 'POST /api/search/multiple',
      getResults: 'GET /api/results',
      getResultsCSV: 'GET /api/results/csv',
      getResultsCSVWithWebsite: 'GET /api/results/csv/with-website',
      getAllResultsCSV: 'GET /api/results/csv/all (returns ZIP with all JSON files as CSV)',
      getMissingQueries: 'POST /api/queries/missing',
      getSitemap: 'POST /api/sitemap (checks sitemap, crawls if not found)',
      getEmails: 'GET /api/emails?url=example.com (extracts emails from website)',
      getEmailsPost: 'POST /api/emails (extracts emails from website with options)',
      uploadCSV: 'POST /api/csv/upload-emails (upload CSV, extract emails)',
      getCSVFiles: 'GET /api/csv/files (list saved CSV files)',
      downloadCSV: 'GET /api/csv/download/:filename (download CSV file)',
      health: 'GET /health'
    }
  });
});

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString() });
});

// Get all result files
app.get('/api/results', async (req, res) => {
  try {
    const files = await placesService.getAllResultFiles();
    
    res.json({
      success: true,
      total_files: files.length,
      files: files.map(f => f.filename),
      files_with_details: files
    });
  } catch (error) {
    console.error('Error getting result files:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Internal server error'
    });
  }
});

// Get missing queries (queries that don't have result files)
app.post('/api/queries/missing', async (req, res) => {
  try {
    const { queries } = req.body;

    // Validate input
    if (!queries) {
      return res.status(400).json({
        success: false,
        error: 'queries parameter is required (array of strings)'
      });
    }

    if (!Array.isArray(queries)) {
      return res.status(400).json({
        success: false,
        error: 'queries must be an array'
      });
    }

    if (queries.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'queries array cannot be empty'
      });
    }

    console.log(`\n🔍 Checking ${queries.length} queries for missing results...`);
    
    // Get missing queries
    const result = await placesService.getMissingQueries(queries);
    
    res.json({
      success: true,
      message: `Found ${result.missing_count} missing queries out of ${result.total} total queries`,
      missing_queries: result.missing,
      existing_queries: result.existing,
      summary: {
        total: result.total,
        missing: result.missing_count,
        existing: result.existing_count
      }
    });

  } catch (error) {
    console.error('Error checking missing queries:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Internal server error'
    });
  }
});

// Get API keys state
app.get('/api/state', async (req, res) => {
  try {
    const state = await stateManager.getAllApiKeysState();
    res.json({
      success: true,
      data: state,
      free_quota_limit: stateManager.FREE_QUOTA_LIMIT
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// Reset API key state
app.post('/api/state/reset', async (req, res) => {
  try {
    const { apiKey, resetAll } = req.body;
    
    if (resetAll) {
      await stateManager.resetAllApiKeysState();
      res.json({
        success: true,
        message: 'All API keys state reset successfully'
      });
    } else if (apiKey) {
      await stateManager.resetApiKeyState(apiKey);
      res.json({
        success: true,
        message: `API key state reset successfully`
      });
    } else {
      res.status(400).json({
        success: false,
        error: 'Either apiKey or resetAll=true is required'
      });
    }
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// Set API key status (active/inactive)
app.post('/api/state/status', async (req, res) => {
  try {
    const { apiKey, isActive } = req.body;
    
    if (!apiKey || typeof isActive !== 'boolean') {
      return res.status(400).json({
        success: false,
        error: 'apiKey and isActive (boolean) are required'
      });
    }
    
    await stateManager.setApiKeyStatus(apiKey, isActive);
    res.json({
      success: true,
      message: `API key status updated to ${isActive ? 'active' : 'inactive'}`
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// Search endpoint
app.post('/api/search', async (req, res) => {
  try {
    const { query } = req.body;

    if (!query || typeof query !== 'string' || query.trim().length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Query parameter is required and must be a non-empty string'
      });
    }

    console.log(`\n🔍 New search request: "${query}"`);
    
    // Search for places
    const result = await placesService.searchAndSavePlaces(query.trim());
    
    res.json({
      success: true,
      message: 'Search completed successfully',
      data: {
        query: result.query,
        filename: result.filename,
        total_results: result.total_results,
        search_date: result.search_date,
        file_path: result.file_path
      }
    });

  } catch (error) {
    console.error('Error in search endpoint:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Internal server error'
    });
  }
});

// Get search endpoint (alternative - query as URL parameter)
app.get('/api/search', async (req, res) => {
  try {
    const { q, query } = req.query;
    const searchQuery = q || query;

    if (!searchQuery || typeof searchQuery !== 'string' || searchQuery.trim().length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Query parameter (q or query) is required in URL'
      });
    }

    console.log(`\n🔍 New search request: "${searchQuery}"`);
    
    // Search for places
    const result = await placesService.searchAndSavePlaces(searchQuery.trim());
    
    res.json({
      success: true,
      message: 'Search completed successfully',
      data: {
        query: result.query,
        filename: result.filename,
        total_results: result.total_results,
        search_date: result.search_date,
        file_path: result.file_path
      }
    });

  } catch (error) {
    console.error('Error in search endpoint:', error);
    
    // Check if error is due to cost threshold
    if (error.message && (error.message.includes('cost threshold') || error.message.includes('Cost threshold'))) {
      const apiKeys = placesService.getApiKeys();
      const status = await stateManager.getApiKeysStatus(apiKeys);
      
      return res.status(402).json({
        success: false,
        error: error.message,
        api_keys_status: status,
        cost_threshold: stateManager.COST_THRESHOLD
      });
    }
    
    res.status(500).json({
      success: false,
      error: error.message || 'Internal server error'
    });
  }
});

// Multiple queries search endpoint
app.post('/api/search/multiple', async (req, res) => {
  try {
    const { queries } = req.body;

    // Validate input
    if (!queries) {
      return res.status(400).json({
        success: false,
        error: 'queries parameter is required (array of strings)'
      });
    }

    if (!Array.isArray(queries)) {
      return res.status(400).json({
        success: false,
        error: 'queries must be an array'
      });
    }

    if (queries.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'queries array cannot be empty'
      });
    }

    // Validate each query
    const validQueries = queries
      .map(q => typeof q === 'string' ? q.trim() : null)
      .filter(q => q && q.length > 0);

    if (validQueries.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'No valid queries found in the array'
      });
    }

    console.log(`\n🔍 Processing ${validQueries.length} queries...`);
    
    // Get API keys for checking availability
    const apiKeys = placesService.getApiKeys();
    if (apiKeys.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'No API keys configured'
      });
    }

    // Check initial API keys status
    const initialStatus = await stateManager.getApiKeysStatus(apiKeys);
    if (initialStatus.available === 0) {
      return res.status(400).json({
        success: false,
        error: `All API keys have reached cost threshold ($${stateManager.COST_THRESHOLD}). No queries can be processed.`,
        api_keys_status: initialStatus,
        unexecuted_queries: validQueries.map((q, idx) => ({
          query: q,
          query_number: idx + 1,
          reason: 'Cost threshold reached before processing'
        }))
      });
    }

    const results = [];
    const errors = [];
    const unexecutedQueries = [];
    const startTime = Date.now();
    let stoppedDueToThreshold = false;

    // Process queries one by one
    for (let i = 0; i < validQueries.length; i++) {
      const query = validQueries[i];
      const queryNumber = i + 1;
      
      // Check if any API key is still available before processing each query
      const hasAvailable = await stateManager.hasAvailableApiKey(apiKeys);
      if (!hasAvailable) {
        console.log(`\n⚠️  Cost threshold reached! Stopping processing at query ${queryNumber}/${validQueries.length}`);
        stoppedDueToThreshold = true;
        
        // Add remaining queries to unexecuted list
        for (let j = i; j < validQueries.length; j++) {
          unexecutedQueries.push({
            query: validQueries[j],
            query_number: j + 1,
            reason: `Cost threshold ($${stateManager.COST_THRESHOLD}) reached. All API keys exhausted.`
          });
        }
        break;
      }
      
      try {
        console.log(`\n[${queryNumber}/${validQueries.length}] Processing: "${query}"`);
        
        const result = await placesService.searchAndSavePlaces(query);
        
        results.push({
          query: result.query,
          success: true,
          filename: result.filename,
          total_results: result.total_results,
          search_date: result.search_date,
          file_path: result.file_path,
          api_key_used: result.api_key_used,
          text_search_requests: result.text_search_requests,
          place_details_requests: result.place_details_requests,
          api_key_cost: result.api_key_cost,
          api_key_remaining_quota: result.api_key_remaining_quota
        });
        
        console.log(`  ✅ [${queryNumber}/${validQueries.length}] Completed: ${result.total_results} results`);
        
      } catch (error) {
        console.error(`  ❌ [${queryNumber}/${validQueries.length}] Error: ${error.message}`);
        
        // Check if error is due to cost threshold
        if (error.message.includes('cost threshold') || error.message.includes('Cost threshold')) {
          stoppedDueToThreshold = true;
          
          // Add current and remaining queries to unexecuted list
          unexecutedQueries.push({
            query: query,
            query_number: queryNumber,
            reason: error.message
          });
          
          for (let j = i + 1; j < validQueries.length; j++) {
            unexecutedQueries.push({
              query: validQueries[j],
              query_number: j + 1,
              reason: `Cost threshold reached. Processing stopped at query ${queryNumber}.`
            });
          }
          break;
        }
        
        errors.push({
          query: query,
          success: false,
          error: error.message || 'Unknown error',
          query_number: queryNumber
        });
      }
      
      // Small delay between queries to avoid rate limiting
      if (i < validQueries.length - 1) {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }

    const endTime = Date.now();
    const totalTime = ((endTime - startTime) / 1000).toFixed(2);

    // Get final API state and status
    const finalState = await stateManager.getAllApiKeysState();
    const finalStatus = await stateManager.getApiKeysStatus(apiKeys);

    // Prepare response
    const response = {
      success: stoppedDueToThreshold ? false : true,
      message: stoppedDueToThreshold 
        ? `Processing stopped due to cost threshold. ${results.length} queries completed, ${unexecutedQueries.length} queries not executed.`
        : `Processed ${validQueries.length} queries`,
      summary: {
        total_queries: validQueries.length,
        successful: results.length,
        failed: errors.length,
        not_executed: unexecutedQueries.length,
        total_time_seconds: totalTime,
        stopped_due_to_threshold: stoppedDueToThreshold
      },
      results: results,
      errors: errors.length > 0 ? errors : undefined,
      unexecuted_queries: unexecutedQueries.length > 0 ? unexecutedQueries : undefined,
      api_state: finalState,
      api_keys_status: finalStatus,
      cost_threshold: stateManager.COST_THRESHOLD
    };

    // Return appropriate status code
    if (stoppedDueToThreshold) {
      res.status(402).json(response); // 402 Payment Required
    } else {
      res.json(response);
    }

  } catch (error) {
    console.error('Error in multiple search endpoint:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Internal server error'
    });
  }
});

// Helper function to flatten nested objects
function flattenObject(obj, prefix = '') {
  const flattened = {};
  
  for (const key in obj) {
    if (obj.hasOwnProperty(key)) {
      const newKey = prefix ? `${prefix}_${key}` : key;
      
      if (obj[key] === null || obj[key] === undefined) {
        flattened[newKey] = '';
      } else if (Array.isArray(obj[key])) {
        // Convert arrays to comma-separated strings
        flattened[newKey] = obj[key].map(item => {
          if (typeof item === 'object' && item !== null) {
            return JSON.stringify(item);
          }
          return String(item);
        }).join('; ');
      } else if (typeof obj[key] === 'object') {
        // Recursively flatten nested objects
        Object.assign(flattened, flattenObject(obj[key], newKey));
      } else {
        flattened[newKey] = obj[key];
      }
    }
  }
  
  return flattened;
}

// Helper function to escape CSV values
function escapeCSV(value) {
  if (value === null || value === undefined) {
    return '';
  }
  
  const stringValue = String(value);
  
  // If value contains comma, newline, or double quote, wrap in quotes and escape quotes
  if (stringValue.includes(',') || stringValue.includes('\n') || stringValue.includes('"')) {
    return `"${stringValue.replace(/"/g, '""')}"`;
  }
  
  return stringValue;
}

// Helper function to parse CSV content
function parseCSV(csvContent) {
  const lines = csvContent.split('\n').filter(line => line.trim());
  if (lines.length === 0) return { headers: [], rows: [] };
  
  // Parse header
  const headers = parseCSVLine(lines[0]);
  const rows = [];
  
  // Parse data rows
  for (let i = 1; i < lines.length; i++) {
    const values = parseCSVLine(lines[i]);
    const row = {};
    headers.forEach((header, index) => {
      row[header] = values[index] || '';
    });
    rows.push(row);
  }
  
  return { headers, rows };
}

// Helper function to parse a single CSV line (handles quoted values)
function parseCSVLine(line) {
  const values = [];
  let current = '';
  let inQuotes = false;
  
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    const nextChar = line[i + 1];
    
    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        // Escaped quote
        current += '"';
        i++; // Skip next quote
      } else {
        // Toggle quote state
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      // End of field
      values.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  
  // Add last field
  values.push(current.trim());
  
  return values;
}

// Helper function to convert array of objects to CSV
function convertToCSV(data) {
  if (!data || data.length === 0) {
    return '';
  }
  
  // Flatten all objects
  const flattenedData = data.map(item => flattenObject(item));
  
  // Get all unique keys from all objects
  const allKeys = new Set();
  flattenedData.forEach(item => {
    Object.keys(item).forEach(key => allKeys.add(key));
  });
  
  // Ensure email column exists
  allKeys.add('email');
  
  // Sort keys for consistent column order (email at the end)
  const sortedKeys = Array.from(allKeys).sort((a, b) => {
    if (a === 'email') return 1;
    if (b === 'email') return -1;
    return a.localeCompare(b);
  });
  
  // Move email to the end
  const emailIndex = sortedKeys.indexOf('email');
  if (emailIndex !== -1) {
    sortedKeys.splice(emailIndex, 1);
    sortedKeys.push('email');
  }
  
  // Create CSV header
  const header = sortedKeys.map(key => escapeCSV(key)).join(',');
  
  // Create CSV rows
  const rows = flattenedData.map(item => {
    return sortedKeys.map(key => {
      const value = key === 'email' ? '' : (item[key] || '');
      return escapeCSV(value);
    }).join(',');
  });
  
  return [header, ...rows].join('\n');
}

// API endpoint to merge all JSON files and convert to CSV
app.get('/api/results/csv', async (req, res) => {
  try {
    const resultsDir = path.join(__dirname, 'results');
    
    // Read all files from results directory
    const files = await fs.readdir(resultsDir);
    const jsonFiles = files.filter(file => file.endsWith('.json'));
    
    if (jsonFiles.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'No JSON files found in results directory'
      });
    }
    
    console.log(`\n📊 Processing ${jsonFiles.length} JSON files...`);
    
    // Read and merge all JSON files
    const allResults = [];
    let totalFilesProcessed = 0;
    let totalRecords = 0;
    
    for (const file of jsonFiles) {
      try {
        const filePath = path.join(resultsDir, file);
        const fileContent = await fs.readFile(filePath, 'utf8');
        const jsonData = JSON.parse(fileContent);
        
        if (jsonData.results && Array.isArray(jsonData.results)) {
          allResults.push(...jsonData.results);
          totalRecords += jsonData.results.length;
          totalFilesProcessed++;
        }
      } catch (error) {
        console.error(`Error processing file ${file}:`, error.message);
        // Continue with other files even if one fails
      }
    }
    
    if (allResults.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'No results found in JSON files'
      });
    }
    
    console.log(`✅ Merged ${totalRecords} records from ${totalFilesProcessed} files`);
    
    // Filter out rows that don't have either phone or website (remove rows with neither)
    const filteredResults = allResults.filter(item => {
      const hasPhone = item.phone && item.phone.trim() !== '';
      const hasWebsite = item.website && item.website.trim() !== '';
      // Keep rows that have at least phone OR website (remove only those with neither)
      return hasPhone || hasWebsite;
    });
    
    const filteredCount = allResults.length - filteredResults.length;
    console.log(`🔍 Filtered out ${filteredCount} records without both phone and website`);
    console.log(`📋 ${filteredResults.length} records remaining (with phone or website or both)`);
    
    if (filteredResults.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'No results found with phone or website'
      });
    }
    
    // Convert to CSV
    const csvContent = convertToCSV(filteredResults);
    
    // Set response headers for CSV
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="merged_results.csv"');
    
    // Send CSV content
    res.send(csvContent);
    
    console.log(`📄 CSV generated successfully with ${filteredResults.length} rows`);
    
  } catch (error) {
    console.error('Error generating CSV:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Internal server error'
    });
  }
});

// API endpoint to merge all JSON files and convert to CSV (only with website)
app.get('/api/results/csv/with-website', async (req, res) => {
  try {
    const resultsDir = path.join(__dirname, 'results');
    
    // Read all files from results directory
    const files = await fs.readdir(resultsDir);
    const jsonFiles = files.filter(file => file.endsWith('.json'));
    
    if (jsonFiles.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'No JSON files found in results directory'
      });
    }
    
    console.log(`\n📊 Processing ${jsonFiles.length} JSON files for website-only CSV...`);
    
    // Read and merge all JSON files
    const allResults = [];
    let totalFilesProcessed = 0;
    let totalRecords = 0;
    
    for (const file of jsonFiles) {
      try {
        const filePath = path.join(resultsDir, file);
        const fileContent = await fs.readFile(filePath, 'utf8');
        const jsonData = JSON.parse(fileContent);
        
        if (jsonData.results && Array.isArray(jsonData.results)) {
          allResults.push(...jsonData.results);
          totalRecords += jsonData.results.length;
          totalFilesProcessed++;
        }
      } catch (error) {
        console.error(`Error processing file ${file}:`, error.message);
        // Continue with other files even if one fails
      }
    }
    
    if (allResults.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'No results found in JSON files'
      });
    }
    
    console.log(`✅ Merged ${totalRecords} records from ${totalFilesProcessed} files`);
    
    // Filter to keep only rows that have website
    const filteredResults = allResults.filter(item => {
      const hasWebsite = item.website && item.website.trim() !== '';
      return hasWebsite;
    });
    
    const filteredCount = allResults.length - filteredResults.length;
    console.log(`🔍 Filtered out ${filteredCount} records without website`);
    console.log(`📋 ${filteredResults.length} records remaining (with website)`);
    
    if (filteredResults.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'No results found with website'
      });
    }
    
    // Convert to CSV
    const csvContent = convertToCSV(filteredResults);
    
    // Set response headers for CSV
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="merged_results_with_website.csv"');
    
    // Send CSV content
    res.send(csvContent);
    
    console.log(`📄 CSV generated successfully with ${filteredResults.length} rows (website only)`);
    
  } catch (error) {
    console.error('Error generating CSV:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Internal server error'
    });
  }
});

// API endpoint to convert all JSON files to individual CSV files and return as ZIP
app.get('/api/results/csv/all', async (req, res) => {
  try {
    const resultsDir = path.join(__dirname, 'results');
    
    // Read all files from results directory
    const files = await fs.readdir(resultsDir);
    const jsonFiles = files.filter(file => file.endsWith('.json'));
    
    if (jsonFiles.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'No JSON files found in results directory'
      });
    }
    
    console.log(`\n📊 Processing ${jsonFiles.length} JSON files to CSV...`);
    
    // Set response headers for ZIP file
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="all_results_csv_${new Date().toISOString().split('T')[0]}.zip"`);
    
    // Create archiver instance
    const archive = archiver('zip', {
      zlib: { level: 9 } // Maximum compression
    });
    
    // Handle archive errors
    archive.on('error', (err) => {
      console.error('Archive error:', err);
      if (!res.headersSent) {
        res.status(500).json({
          success: false,
          error: 'Error creating ZIP file: ' + err.message
        });
      }
    });
    
    // Pipe archive data to response
    archive.pipe(res);
    
    let processedFiles = 0;
    let totalRecords = 0;
    const errors = [];
    
    // Process each JSON file
    for (const file of jsonFiles) {
      try {
        const filePath = path.join(resultsDir, file);
        const fileContent = await fs.readFile(filePath, 'utf8');
        const jsonData = JSON.parse(fileContent);
        
        if (jsonData.results && Array.isArray(jsonData.results) && jsonData.results.length > 0) {
          // Convert results to CSV
          const csvContent = convertToCSV(jsonData.results);
          
          // Create CSV filename (replace .json with .csv)
          const csvFilename = file.replace('.json', '.csv');
          
          // Add CSV file to archive
          archive.append(csvContent, { name: csvFilename });
          
          totalRecords += jsonData.results.length;
          processedFiles++;
        }
      } catch (error) {
        console.error(`Error processing file ${file}:`, error.message);
        errors.push({
          file: file,
          error: error.message
        });
        // Continue with other files even if one fails
      }
    }
    
    // Finalize the archive
    await archive.finalize();
    
    console.log(`✅ ZIP file created: ${processedFiles} CSV files, ${totalRecords} total records`);
    if (errors.length > 0) {
      console.log(`⚠️  ${errors.length} files had errors`);
    }
    
  } catch (error) {
    console.error('Error generating ZIP file:', error);
    if (!res.headersSent) {
      res.status(500).json({
        success: false,
        error: error.message || 'Internal server error'
      });
    }
  }
});

// Get website URLs endpoint - checks sitemap first, then crawls if not found
app.post('/api/sitemap', async (req, res) => {
  try {
    const { url, website, maxPages, maxDepth } = req.body;
    const websiteUrl = url || website;

    if (!websiteUrl || typeof websiteUrl !== 'string' || websiteUrl.trim().length === 0) {
      return res.status(400).json({
        success: false,
        error: 'URL parameter is required (use "url" or "website" in request body)'
      });
    }

    const options = {};
    if (maxPages && typeof maxPages === 'number') options.maxPages = maxPages;
    if (maxDepth && typeof maxDepth === 'number') options.maxDepth = maxDepth;

    // Get URLs from sitemap or crawl
    const result = await sitemapService.getWebsiteUrls(websiteUrl.trim(), options);
    
    res.json({
      success: true,
      method: result.method,
      message: result.method === 'sitemap' 
        ? `Found ${result.total_urls} URLs from sitemap`
        : `Crawled website and found ${result.total_urls} URLs`,
      website_url: websiteUrl,
      total_urls: result.total_urls,
      urls: result.urls,
      sitemap_url: result.sitemap_url || null
    });

  } catch (error) {
    console.error('Error getting website URLs:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Internal server error'
    });
  }
});

// Get website URLs endpoint (alternative - URL as query parameter)
app.get('/api/sitemap', async (req, res) => {
  try {
    const { url, website, maxPages, maxDepth } = req.query;
    const websiteUrl = url || website;

    if (!websiteUrl || typeof websiteUrl !== 'string' || websiteUrl.trim().length === 0) {
      return res.status(400).json({
        success: false,
        error: 'URL parameter is required (use ?url=example.com or ?website=example.com in URL)'
      });
    }

    const options = {};
    if (maxPages && typeof maxPages === 'string' && !isNaN(maxPages)) options.maxPages = parseInt(maxPages);
    if (maxDepth && typeof maxDepth === 'string' && !isNaN(maxDepth)) options.maxDepth = parseInt(maxDepth);

    // Get URLs from sitemap or crawl
    const result = await sitemapService.getWebsiteUrls(websiteUrl.trim(), options);
    
    res.json({
      success: true,
      method: result.method,
      message: result.method === 'sitemap' 
        ? `Found ${result.total_urls} URLs from sitemap`
        : `Crawled website and found ${result.total_urls} URLs`,
      website_url: websiteUrl,
      total_urls: result.total_urls,
      urls: result.urls,
      sitemap_url: result.sitemap_url || null
    });

  } catch (error) {
    console.error('Error getting website URLs:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Internal server error'
    });
  }
});

// Extract emails from website endpoint
app.post('/api/emails', async (req, res) => {
  try {
    const { url, website, maxPages, maxDepth, timeout, delay } = req.body;
    const websiteUrl = url || website;

    if (!websiteUrl || typeof websiteUrl !== 'string' || websiteUrl.trim().length === 0) {
      return res.status(400).json({
        success: false,
        error: 'URL parameter is required (use "url" or "website" in request body)'
      });
    }

    const options = {};
    if (maxPages && typeof maxPages === 'number') options.maxPages = maxPages;
    if (maxDepth && typeof maxDepth === 'number') options.maxDepth = maxDepth;
    if (timeout && typeof timeout === 'number') options.timeout = timeout;
    if (delay && typeof delay === 'number') options.delay = delay;

    // Use smart email extraction: tries sitemap first, then crawls if needed
    const result = await sitemapService.getWebsiteEmails(websiteUrl.trim(), options);

    if (result.success) {
      res.json({
        success: true,
        message: `Found ${result.total_emails} unique email(s) from ${result.pages_checked} page(s)`,
        website_url: websiteUrl,
        method: result.method,
        total_pages_checked: result.pages_checked,
        total_emails_found: result.total_emails,
        emails: result.emails,
        email_sources: result.email_sources,
        sitemap_url: result.sitemap_url || null,
        crawl_stats: result.crawl_stats || null
      });
    } else {
      res.status(404).json({
        success: false,
        message: result.message || 'No emails found',
        website_url: websiteUrl,
        method: result.method,
        total_emails_found: 0,
        emails: []
      });
    }

  } catch (error) {
    console.error('Error extracting emails:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Internal server error'
    });
  }
});

// Extract emails from website endpoint (GET - simple URL parameter)
app.get('/api/emails', async (req, res) => {
  try {
    const { url, website } = req.query;
    const websiteUrl = url || website;

    if (!websiteUrl || typeof websiteUrl !== 'string' || websiteUrl.trim().length === 0) {
      return res.status(400).json({
        success: false,
        error: 'URL parameter is required (use ?url=example.com or ?website=example.com in URL)'
      });
    }

    // Default options for email extraction
    const options = {
      timeout: 8000,
      delay: 100
    };

    // Optional query parameters
    if (req.query.maxPages && !isNaN(req.query.maxPages)) {
      options.maxPages = parseInt(req.query.maxPages);
    }
    if (req.query.maxDepth && !isNaN(req.query.maxDepth)) {
      options.maxDepth = parseInt(req.query.maxDepth);
    }
    if (req.query.timeout && !isNaN(req.query.timeout)) {
      options.timeout = parseInt(req.query.timeout);
    }
    if (req.query.delay && !isNaN(req.query.delay)) {
      options.delay = parseInt(req.query.delay);
    }

    console.log(`\n📧 Extracting emails from: ${websiteUrl}`);

    // Use smart email extraction: tries sitemap first, then crawls if needed
    const result = await sitemapService.getWebsiteEmails(websiteUrl.trim(), options);

    if (result.success && result.total_emails > 0) {
      res.json({
        success: true,
        website_url: websiteUrl,
        emails: result.emails,
        total_emails: result.total_emails,
        pages_checked: result.pages_checked,
        method: result.method
      });
    } else {
      res.json({
        success: false,
        website_url: websiteUrl,
        emails: [],
        total_emails: 0,
        message: result.message || 'No emails found on this website'
      });
    }

  } catch (error) {
    console.error('Error extracting emails:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Internal server error'
    });
  }
});

// Helper function to get latest CSV file from csv_results folder
async function getLatestCSVFile() {
  const outputDir = path.join(__dirname, 'csv_results');
  try {
    await fs.access(outputDir);
    const files = await fs.readdir(outputDir);
    const csvFiles = files
      .filter(file => file.endsWith('.csv'))
      .map(file => {
        const filePath = path.join(outputDir, file);
        const stats = fsSync.statSync(filePath);
        return {
          filename: file,
          path: filePath,
          modified: stats.mtime
        };
      })
      .sort((a, b) => b.modified - a.modified);
    
    return csvFiles.length > 0 ? csvFiles[0] : null;
  } catch {
    return null;
  }
}

// Function to process CSV file (extracted from endpoint for reuse)
async function processCSVFile(filePath, savedFilePath, filename, isNewUpload = false) {
  return new Promise((resolve, reject) => {
    const rows = [];
    const headers = [];

    fsSync.createReadStream(filePath)
      .pipe(csv())
      .on('headers', (headerList) => {
        headers.push(...headerList);
        if (!headers.some(h => h.toLowerCase() === 'email')) {
          headers.push('email');
        }
      })
      .on('data', (row) => {
        rows.push(row);
      })
      .on('end', async () => {
        try {
          // Find website column
          const websiteColumn = headers.find(h => 
            h.toLowerCase().includes('website') || 
            h.toLowerCase().includes('url') ||
            h.toLowerCase().includes('site')
          );

          if (!websiteColumn) {
            return reject(new Error('Website column not found in CSV'));
          }

          // Ensure email column exists
          rows.forEach(row => {
            if (!row.hasOwnProperty('email')) {
              row.email = '';
            }
            const email = (row.email || '').trim().toLowerCase();
            if (email === '' || email === 'null' || email === 'undefined') {
              row.email = '';
            }
          });

          // Save initial file if new upload
          if (isNewUpload) {
            const updatedCSV = convertRowsToCSV(headers, rows);
            await fs.writeFile(savedFilePath, updatedCSV, 'utf8');
            console.log(`\n💾 CSV file saved: ${filename}`);
          }

          // Helper function to update CSV file
          const updateCSVFile = async () => {
            const updatedCSV = convertRowsToCSV(headers, rows);
            await fs.writeFile(savedFilePath, updatedCSV, 'utf8');
          };

          // Count rows that need processing
          const rowsToProcess = rows.filter(row => {
            const email = (row.email || '').trim().toLowerCase();
            return email === '' || email === 'null' || email === 'undefined';
          });
          
          const alreadyProcessed = rows.length - rowsToProcess.length;
          console.log(`📊 Status: ${alreadyProcessed} rows already processed, ${rowsToProcess.length} rows remaining`);

          if (rowsToProcess.length === 0) {
            console.log(`✅ All rows already processed!`);
            return resolve({
              success: true,
              message: 'All rows already processed',
              stats: {
                total_rows: rows.length,
                already_processed: alreadyProcessed,
                newly_processed: 0,
                emails_found: 0,
                not_found: 0
              }
            });
          }

          // Process rows with queue system (100 parallel, continuous processing)
          let processed = 0;
          let emailsFound = 0;
          let notFoundCount = 0;
          const errors = [];
          
          const rowsToProcessList = rows.filter((row, index) => {
            const website = row[websiteColumn];
            const email = (row.email || '').trim().toLowerCase();
            
            if (!website || website.trim().length === 0) {
              if (!row.email) {
                row.email = '';
              }
              return false;
            }
            
            // Skip if already processed
            if (email !== '' && email !== 'null' && email !== 'undefined' && email !== 'not_found') {
              return false;
            }
            
            if (email === 'not_found') {
              return false;
            }
            
            return true;
          });

          // Queue-based processing: 100 parallel, continuous
          const maxConcurrent = 100;
          let currentIndex = 0;
          const activePromises = new Set();
          
          const processWebsite = async (row) => {
            const website = row[websiteColumn];
            
            try {
              const emailOptions = {
                timeout: 8000,
                delay: 100
              };
              
              const emailResult = await sitemapService.getWebsiteEmails(website.trim(), emailOptions);
              
              if (emailResult.success && emailResult.total_emails > 0) {
                const emailsString = emailResult.emails.join('^');
                row.email = emailsString;
                emailsFound += emailResult.total_emails;
                console.log(`${website} → Email extracted: ${emailsString}`);
              } else {
                row.email = 'not_found';
                notFoundCount++;
                console.log(`${website} → Not found`);
              }
              
              // Update CSV file immediately after each website completes
              await updateCSVFile();
              processed++;
              
            } catch (error) {
              row.email = 'not_found';
              notFoundCount++;
              errors.push({
                website: website,
                error: error.message
              });
              console.log(`${website} → Not found (error: ${error.message})`);
              
              // Update CSV file even on error
              await updateCSVFile();
              processed++;
            }
          };
          
          // Start initial batch of 100
          while (currentIndex < rowsToProcessList.length || activePromises.size > 0) {
            // Add new promises until we have 100 active
            while (activePromises.size < maxConcurrent && currentIndex < rowsToProcessList.length) {
              const row = rowsToProcessList[currentIndex];
              currentIndex++;
              
              const promise = processWebsite(row).finally(() => {
                activePromises.delete(promise);
              });
              
              activePromises.add(promise);
            }
            
            // Wait for at least one to complete before adding more
            if (activePromises.size > 0) {
              await Promise.race(Array.from(activePromises));
            }
          }
          
          console.log(`\n✅ Processing complete: ${filename}`);
          console.log(`📊 Summary: ${processed} websites processed, ${emailsFound} emails found, ${notFoundCount} marked as not_found`);

          resolve({
            success: true,
            message: `Processed ${processed} websites: ${emailsFound} emails found, ${notFoundCount} not found`,
            filename: filename,
            file_path: savedFilePath,
            stats: {
              total_rows: rows.length,
              already_processed: alreadyProcessed,
              newly_processed: processed,
              emails_found: emailsFound,
              not_found: notFoundCount,
              errors: errors.length
            },
            errors: errors.length > 0 ? errors : undefined
          });

        } catch (error) {
          reject(error);
        }
      })
      .on('error', (error) => {
        reject(error);
      });
  });
}

// CSV upload and email extraction endpoint (with file upload)
app.post('/api/csv/upload-emails', upload.single('csvfile'), async (req, res) => {
  try {
    let filePath;
    let isNewUpload = false;
    let savedFilePath;
    let filename;
    
    // Check if file is uploaded or use existing file
    if (req.file) {
      filePath = req.file.path;
      isNewUpload = true;
      console.log(`\n📄 Processing new CSV file: ${req.file.originalname}`);
    } else {
      // Try to find existing CSV file
      const latestFile = await getLatestCSVFile();
      if (latestFile) {
        filePath = latestFile.path;
        filename = latestFile.filename;
        savedFilePath = latestFile.path;
        console.log(`\n📄 Resuming from existing CSV file: ${filename}`);
      } else {
        return res.status(400).json({
          success: false,
          error: 'No CSV file uploaded and no existing file found. Please upload a file with field name "csvfile"'
        });
      }
    }
    
    // Parse CSV using csv-parser
    const rows = [];
    const headers = [];

    return new Promise((resolve, reject) => {
      fsSync.createReadStream(filePath)
        .pipe(csv())
        .on('headers', (headerList) => {
          headers.push(...headerList);
          // Ensure email column exists
          if (!headers.some(h => h.toLowerCase() === 'email')) {
            headers.push('email');
          }
        })
        .on('data', (row) => {
          rows.push(row);
        })
        .on('end', async () => {
          try {
            // Clean up uploaded file if it was a new upload
            if (isNewUpload && req.file) {
              await fs.unlink(filePath);
            }

            if (rows.length === 0) {
              return res.status(400).json({
                success: false,
                error: 'No data rows found in CSV'
              });
            }

            // Find website column (case-insensitive)
            const websiteColumn = headers.find(h => 
              h.toLowerCase().includes('website') || 
              h.toLowerCase().includes('url') ||
              h.toLowerCase().includes('site')
            );

            if (!websiteColumn) {
              return res.status(400).json({
                success: false,
                error: 'Website column not found in CSV. Please ensure a column named "website", "url", or "site" exists.'
              });
            }

            console.log(`✅ Found ${rows.length} rows with website column: "${websiteColumn}"`);

            // Ensure email column exists in each row
            rows.forEach(row => {
              if (!row.hasOwnProperty('email')) {
                row.email = '';
              }
              // Normalize email value
              if (!row.email || row.email.trim() === '') {
                row.email = '';
              }
            });

            // Save CSV file first (only if new upload)
            const outputDir = path.join(__dirname, 'csv_results');
            await fs.mkdir(outputDir, { recursive: true });
            
            if (isNewUpload) {
              const timestamp = new Date().toISOString().replace(/[:.]/g, '-').split('T')[0];
              filename = `emails_extracted_${timestamp}.csv`;
              savedFilePath = path.join(outputDir, filename);
            }
            
            // Helper function to update CSV file
            const updateCSVFile = async () => {
              const updatedCSV = convertRowsToCSV(headers, rows);
              await fs.writeFile(savedFilePath, updatedCSV, 'utf8');
            };
            
            // Save initial CSV file (only if new upload)
            if (isNewUpload) {
              await updateCSVFile();
              console.log(`\n💾 CSV file saved: ${filename} (will be updated as emails are found)`);
            } else {
              console.log(`\n💾 Continuing with existing file: ${filename}`);
            }

            // Count rows that need processing (skip rows with emails or "not_found")
            const rowsToProcess = rows.filter(row => {
              const email = (row.email || '').trim().toLowerCase();
              return email === '' || email === 'null' || email === 'undefined';
            });
            
            const alreadyProcessed = rows.length - rowsToProcess.length;
            console.log(`📊 Status: ${alreadyProcessed} rows already processed, ${rowsToProcess.length} rows remaining`);

            // Process each row
            let processed = 0;
            let emailsFound = 0;
            let notFoundCount = 0;
            const errors = [];

            for (let i = 0; i < rows.length; i++) {
              const row = rows[i];
              const website = row[websiteColumn];
              const email = (row.email || '').trim().toLowerCase();
              
              // Skip if no website
              if (!website || website.trim().length === 0) {
                if (!row.email) {
                  row.email = '';
                }
                continue;
              }
              
              // Skip if already has emails or marked as not_found
              if (email !== '' && email !== 'null' && email !== 'undefined' && email !== 'not_found') {
                continue; // Already processed, skip
              }
              
              // Skip if marked as not_found
              if (email === 'not_found') {
                continue; // Already marked as not found, skip
              }

              try {
                processed++;
                const totalRemaining = rowsToProcess.length;
                console.log(`\n[${processed}/${totalRemaining}] Processing: ${website}`);
                
                // Extract emails from website
                const emailOptions = {
                  timeout: 8000,
                  delay: 300 // Faster delay for batch processing
                };
                
                const emailResult = await sitemapService.getWebsiteEmails(website.trim(), emailOptions);
                
                if (emailResult.success && emailResult.total_emails > 0) {
                  // Join multiple emails with ^
                  const emailsString = emailResult.emails.join('^');
                  row.email = emailsString;
                  emailsFound += emailResult.total_emails;
                  console.log(`  ✅ Found ${emailResult.total_emails} email(s)`);
                  
                  // Update CSV file immediately after finding emails
                  await updateCSVFile();
                  console.log(`  💾 File updated with emails`);
                } else {
                  // Mark as not_found if no emails found
                  row.email = 'not_found';
                  notFoundCount++;
                  console.log(`  ❌ No emails found - marked as "not_found"`);
                  
                  // Update CSV file with not_found
                  await updateCSVFile();
                  console.log(`  💾 File updated with "not_found"`);
                }
                
                // Small delay to avoid overwhelming servers
                if (i < rows.length - 1) {
                  await new Promise(resolve => setTimeout(resolve, 200));
                }
                
              } catch (error) {
                console.error(`  ⚠️  Error processing ${website}: ${error.message}`);
                row.email = 'not_found';
                notFoundCount++;
                errors.push({
                  website: website,
                  error: error.message
                });
                
                // Update CSV file with not_found on error
                await updateCSVFile();
              }
            }
            
            console.log(`\n✅ Final CSV file: ${filename}`);
            console.log(`📊 Summary: ${processed} websites processed, ${emailsFound} emails found, ${notFoundCount} marked as not_found`);

            res.json({
              success: true,
              message: `Processed ${processed} websites: ${emailsFound} emails found, ${notFoundCount} not found`,
              filename: filename,
              file_path: savedFilePath,
              stats: {
                total_rows: rows.length,
                already_processed: alreadyProcessed,
                newly_processed: processed,
                emails_found: emailsFound,
                not_found: notFoundCount,
                errors: errors.length
              },
              errors: errors.length > 0 ? errors : undefined
            });

            resolve();
          } catch (error) {
            reject(error);
          }
        })
        .on('error', async (error) => {
          // Clean up uploaded file on error
          try {
            await fs.unlink(filePath);
          } catch (e) {
            // Ignore cleanup errors
          }
          reject(error);
        });
    });

  } catch (error) {
    console.error('Error processing CSV:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Internal server error'
    });
  }
});

// Helper function to convert rows back to CSV
function convertRowsToCSV(headers, rows) {
  // Escape CSV values
  const escapeValue = (value) => {
    if (value === null || value === undefined) return '';
    const str = String(value);
    if (str.includes(',') || str.includes('\n') || str.includes('"')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  // Create header row
  const headerRow = headers.map(escapeValue).join(',');
  
  // Create data rows
  const dataRows = rows.map(row => {
    return headers.map(header => escapeValue(row[header] || '')).join(',');
  });

  return [headerRow, ...dataRows].join('\n');
}

// Get saved CSV files endpoint
app.get('/api/csv/files', async (req, res) => {
  try {
    const outputDir = path.join(__dirname, 'csv_results');
    
    // Check if directory exists
    try {
      await fs.access(outputDir);
    } catch {
      return res.json({
        success: true,
        files: [],
        message: 'No CSV files found'
      });
    }

    const files = await fs.readdir(outputDir);
    const csvFiles = files
      .filter(file => file.endsWith('.csv'))
      .map(file => {
        const filePath = path.join(outputDir, file);
        const stats = fsSync.statSync(filePath);
        return {
          filename: file,
          size: stats.size,
          created: stats.birthtime,
          modified: stats.mtime
        };
      })
      .sort((a, b) => b.modified - a.modified); // Sort by most recent

    res.json({
      success: true,
      total_files: csvFiles.length,
      files: csvFiles
    });

  } catch (error) {
    console.error('Error getting CSV files:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Internal server error'
    });
  }
});

// Download CSV file endpoint
app.get('/api/csv/download/:filename', async (req, res) => {
  try {
    const filename = req.params.filename;
    
    // Security: prevent directory traversal
    if (filename.includes('..') || filename.includes('/') || filename.includes('\\')) {
      return res.status(400).json({
        success: false,
        error: 'Invalid filename'
      });
    }

    const filePath = path.join(__dirname, 'csv_results', filename);
    
    // Check if file exists
    try {
      await fs.access(filePath);
    } catch {
      return res.status(404).json({
        success: false,
        error: 'File not found'
      });
    }

    // Send file
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    
    const fileContent = await fs.readFile(filePath, 'utf8');
    res.send(fileContent);

  } catch (error) {
    console.error('Error downloading CSV file:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Internal server error'
    });
  }
});

// Start server
app.listen(PORT, () => {
  console.log(`🚀 Server is running on http://localhost:${PORT}`);
  console.log(`📡 API Endpoint: POST http://localhost:${PORT}/api/search`);
  console.log(`📡 API Endpoint: GET http://localhost:${PORT}/api/search?q=your+query`);
  console.log(`📡 API Endpoint: POST http://localhost:${PORT}/api/search/multiple`);
  console.log(`📡 API Endpoint: GET http://localhost:${PORT}/api/results/csv`);
  console.log(`📡 API Endpoint: GET http://localhost:${PORT}/api/results/csv/with-website`);
  console.log(`📡 API Endpoint: GET http://localhost:${PORT}/api/results/csv/all (returns ZIP with all JSON files as CSV)`);
  console.log(`📡 API Endpoint: POST http://localhost:${PORT}/api/sitemap (auto: sitemap → crawl)`);
  console.log(`📡 API Endpoint: GET http://localhost:${PORT}/api/sitemap?url=example.com`);
  console.log(`📡 API Endpoint: GET http://localhost:${PORT}/api/emails?url=example.com (extract emails from website)`);
  console.log(`📡 API Endpoint: POST http://localhost:${PORT}/api/emails (extract emails from website with options)`);
  console.log(`📡 API Endpoint: POST http://localhost:${PORT}/api/csv/upload-emails (upload CSV file with field name "csvfile", extract emails)`);
  console.log(`📡 API Endpoint: GET http://localhost:${PORT}/api/csv/files (list saved CSV files)`);
  console.log(`📡 API Endpoint: GET http://localhost:${PORT}/api/csv/download/:filename (download CSV)`);
  
  // Ensure uploads directory exists
  const uploadsDir = path.join(__dirname, 'uploads');
  if (!fsSync.existsSync(uploadsDir)) {
    fsSync.mkdirSync(uploadsDir, { recursive: true });
  }
  
  // Ensure csv_results directory exists
  const csvResultsDir = path.join(__dirname, 'csv_results');
  if (!fsSync.existsSync(csvResultsDir)) {
    fsSync.mkdirSync(csvResultsDir, { recursive: true });
  }
  
  if (!process.env.GOOGLE_PLACES_API_KEY) {
    console.warn('⚠️  Warning: GOOGLE_PLACES_API_KEY is not set in environment variables');
  }
});

