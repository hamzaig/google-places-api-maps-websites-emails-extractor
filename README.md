# Google Places API - Express Server

A comprehensive Express.js API server for searching businesses using Google Places API (New) with advanced features including multiple API key management, automatic quota handling, email extraction, sitemap crawling, and CSV processing.

## Table of Contents

- [Features](#features)
- [Setup Instructions](#setup-instructions)
- [API Endpoints](#api-endpoints)
- [Usage Examples](#usage-examples)
- [State Management](#state-management)
- [File Structure](#file-structure)
- [Configuration](#configuration)
- [Error Handling](#error-handling)
- [Important Notes](#important-notes)

## Features

- ✅ **Express.js REST API Server** - Full-featured API with CORS support
- ✅ **Google Places API (New)** - Uses the latest Places API endpoints
- ✅ **Multiple API Key Support** - Automatic switching when quota is exceeded
- ✅ **Smart Quota Management** - Tracks usage and costs per API key
- ✅ **Automatic Cost Tracking** - Real-time cost calculation ($32/1000 text searches, $17/1000 place details)
- ✅ **Result Persistence** - Saves search results to JSON files
- ✅ **CSV Export** - Convert JSON results to CSV format
- ✅ **Email Extraction** - Extract email addresses from websites
- ✅ **Sitemap Support** - Automatically checks sitemaps and crawls websites
- ✅ **CSV Processing** - Upload CSV files and extract emails from websites
- ✅ **Batch Processing** - Process multiple queries sequentially
- ✅ **Missing Query Detection** - Check which queries haven't been executed yet
- ✅ **State Management** - Track API usage across restarts

## Setup Instructions

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure API Key(s)

Create a `.env` file in the root directory:

```env
# Single API key
GOOGLE_PLACES_API_KEY=your_actual_api_key_here

# OR Multiple API keys (comma-separated) for auto-switching
GOOGLE_PLACES_API_KEY=key1,key2,key3

# OR use separate variable name
GOOGLE_PLACES_API_KEYS=key1,key2,key3

# Optional: Set custom port (default: 3000)
PORT=3000
```

**Important:** 
- Multiple API keys enable automatic switching when one exceeds the $200 free quota limit
- The system automatically tracks usage and switches to the next available key
- API keys should have **Places API (New)** enabled in Google Cloud Console

### 3. Start the Server

```bash
# Development mode with auto-reload (requires nodemon)
npm start

# Production mode
npm run dev
```

Server will start on `http://localhost:3000` (or the PORT specified in .env)

## API Endpoints

### Health & Information

#### `GET /`
Get API information and available endpoints.

**Response:**
```json
{
  "message": "Google Places API Server",
  "endpoints": {
    "search": "POST /api/search",
    "searchMultiple": "POST /api/search/multiple",
    "getResults": "GET /api/results",
    ...
  }
}
```

#### `GET /health`
Health check endpoint.

**Response:**
```json
{
  "status": "OK",
  "timestamp": "2025-12-05T15:58:17.994Z"
}
```

### Search Endpoints

#### `POST /api/search`
Search for businesses and save results to JSON file.

**Request Body:**
```json
{
  "query": "plumbers in lahore"
}
```

**Response:**
```json
{
  "success": true,
  "message": "Search completed successfully",
  "data": {
    "query": "plumbers in lahore",
    "filename": "plumbers_in_lahore_2025-12-05.json",
    "total_results": 60,
    "search_date": "2025-12-05T15:58:17.994Z",
    "file_path": "/path/to/results/plumbers_in_lahore_2025-12-05.json"
  }
}
```

#### `GET /api/search?q=your+query`
Alternative endpoint using URL query parameter.

**Example:**
```
GET http://localhost:3000/api/search?q=plumbers%20in%20lahore
```

#### `POST /api/search/multiple`
Search for multiple queries and process them sequentially.

**Request Body:**
```json
{
  "queries": [
    "plumbers in lahore",
    "electricians in karachi",
    "doctors in islamabad"
  ]
}
```

**Response:**
```json
{
  "success": true,
  "message": "Processed 3 queries",
  "summary": {
    "total_queries": 3,
    "successful": 3,
    "failed": 0,
    "not_executed": 0,
    "total_time_seconds": "125.50",
    "stopped_due_to_threshold": false
  },
  "results": [
    {
      "query": "plumbers in lahore",
      "success": true,
      "filename": "plumbers_in_lahore_2025-12-05.json",
      "total_results": 60,
      "search_date": "2025-12-05T15:58:17.994Z",
      "file_path": "/path/to/results/plumbers_in_lahore_2025-12-05.json",
      "api_key_used": "AIzaSyBxxx...",
      "text_search_requests": 3,
      "place_details_requests": 60,
      "api_key_cost": "18.50",
      "api_key_remaining_quota": "181.50"
    }
  ],
  "errors": [],
  "api_state": { ... },
  "api_keys_status": { ... },
  "cost_threshold": 190
}
```

**Note:** 
- Queries are processed sequentially to avoid rate limiting
- Processing stops automatically if all API keys exceed the cost threshold ($190)
- Each query creates a separate JSON file

### Results Endpoints

#### `GET /api/results`
Get list of all result files.

**Response:**
```json
{
  "success": true,
  "total_files": 5,
  "files": [
    "plumbers_in_lahore_2025-12-05.json",
    "electricians_in_karachi_2025-12-05.json"
  ],
  "files_with_details": [
    {
      "filename": "plumbers_in_lahore_2025-12-05.json",
      "size": 125430,
      "created": "2025-12-05T15:58:17.994Z",
      "modified": "2025-12-05T15:58:17.994Z"
    }
  ]
}
```

#### `GET /api/results/csv`
Merge all JSON result files and convert to CSV. Filters out rows without phone or website.

**Response:** CSV file download

**Note:** Only includes businesses with at least phone OR website

#### `GET /api/results/csv/with-website`
Merge all JSON result files and convert to CSV. Only includes businesses with websites.

**Response:** CSV file download

#### `GET /api/results/csv/all`
Convert all JSON files to individual CSV files and return as ZIP archive.

**Response:** ZIP file download containing all CSV files

### Query Management

#### `POST /api/queries/missing`
Get queries that don't have result files yet.

**Request Body:**
```json
{
  "queries": [
    "Doctors in Adelanto, California",
    "Doctors in Agoura Hills, California",
    "Doctors in Alameda, California"
  ]
}
```

**Response:**
```json
{
  "success": true,
  "message": "Found 2 missing queries out of 3 total queries",
  "missing_queries": [
    "Doctors in Adelanto, California",
    "Doctors in Agoura Hills, California"
  ],
  "existing_queries": [
    "Doctors in Alameda, California"
  ],
  "summary": {
    "total": 3,
    "missing": 2,
    "existing": 1
  }
}
```

**Use Case:** Check which queries need to be executed before running batch searches.

### State Management Endpoints

#### `GET /api/state`
Get state of all API keys (usage, costs, quota status).

**Response:**
```json
{
  "success": true,
  "data": {
    "api_key_1": {
      "totalRequests": 150,
      "textSearchRequests": 50,
      "placeDetailsRequests": 100,
      "cost": 18.5,
      "lastUsed": "2025-12-05T15:58:17.994Z",
      "isActive": true,
      "quotaExceeded": false
    }
  },
  "free_quota_limit": 200
}
```

#### `POST /api/state/reset`
Reset API key state (for monthly reset or testing).

**Request Body (Reset Specific Key):**
```json
{
  "apiKey": "your_api_key_here"
}
```

**Request Body (Reset All Keys):**
```json
{
  "resetAll": true
}
```

#### `POST /api/state/status`
Manually set API key as active/inactive.

**Request Body:**
```json
{
  "apiKey": "your_api_key_here",
  "isActive": true
}
```

### Sitemap & Website Endpoints

#### `POST /api/sitemap`
Get website URLs by checking sitemap first, then crawling if not found.

**Request Body:**
```json
{
  "url": "example.com",
  "maxPages": 100,
  "maxDepth": 5
}
```

**Response:**
```json
{
  "success": true,
  "method": "sitemap",
  "message": "Found 45 URLs from sitemap",
  "website_url": "example.com",
  "total_urls": 45,
  "urls": [
    "https://example.com/contact",
    "https://example.com/about"
  ],
  "sitemap_url": "https://example.com/sitemap.xml"
}
```

#### `GET /api/sitemap?url=example.com`
Alternative endpoint using URL query parameter.

### Email Extraction Endpoints

#### `POST /api/emails`
Extract email addresses from a website.

**Request Body:**
```json
{
  "url": "example.com",
  "maxPages": 50,
  "maxDepth": 3,
  "timeout": 8000,
  "delay": 300
}
```

**Response:**
```json
{
  "success": true,
  "message": "Found 3 unique email(s) from 12 page(s)",
  "website_url": "example.com",
  "method": "sitemap",
  "total_pages_checked": 12,
  "total_emails_found": 3,
  "emails": [
    "contact@example.com",
    "info@example.com",
    "support@example.com"
  ],
  "email_sources": [
    {
      "url": "https://example.com/contact",
      "emails_found": 2,
      "emails": ["contact@example.com", "info@example.com"]
    }
  ],
  "sitemap_url": "https://example.com/sitemap.xml"
}
```

**Note:** 
- Tries common email pages first (contact, about, etc.)
- Falls back to sitemap if common pages don't have emails
- Automatically filters to email-containing pages

#### `GET /api/emails?url=example.com`
Simple email extraction using URL query parameter.

**Query Parameters:**
- `url` or `website` - Website URL (required)
- `maxPages` - Maximum pages to check (optional)
- `maxDepth` - Maximum crawl depth (optional)
- `timeout` - Request timeout in ms (optional, default: 8000)
- `delay` - Delay between requests in ms (optional, default: 100)

### CSV Processing Endpoints

#### `POST /api/csv/upload-emails`
Upload a CSV file and extract emails from websites listed in the CSV.

**Request:** 
- Content-Type: `multipart/form-data`
- Field name: `csvfile`
- File: CSV file with a column containing website URLs (column name should include "website", "url", or "site")

**Response:**
```json
{
  "success": true,
  "message": "Processed 50 websites: 35 emails found, 15 not found",
  "filename": "emails_extracted_2025-12-05.csv",
  "file_path": "/path/to/csv_results/emails_extracted_2025-12-05.csv",
  "stats": {
    "total_rows": 50,
    "already_processed": 0,
    "newly_processed": 50,
    "emails_found": 35,
    "not_found": 15,
    "errors": 0
  }
}
```

**Features:**
- Automatically detects website column (case-insensitive)
- Adds "email" column if it doesn't exist
- Processes websites in parallel (100 concurrent)
- Updates CSV file after each website is processed
- Skips rows that already have emails or are marked as "not_found"
- Can resume from existing CSV file if no new file is uploaded

**Note:** If no file is uploaded, the endpoint will resume processing from the most recent CSV file in `csv_results/` directory.

#### `GET /api/csv/files`
List all saved CSV files.

**Response:**
```json
{
  "success": true,
  "total_files": 3,
  "files": [
    {
      "filename": "emails_extracted_2025-12-05.csv",
      "size": 125430,
      "created": "2025-12-05T15:58:17.994Z",
      "modified": "2025-12-05T20:30:45.123Z"
    }
  ]
}
```

#### `GET /api/csv/download/:filename`
Download a specific CSV file.

**Example:**
```
GET http://localhost:3000/api/csv/download/emails_extracted_2025-12-05.csv
```

## Usage Examples

### Using cURL

**Single Search (POST):**
```bash
curl -X POST http://localhost:3000/api/search \
  -H "Content-Type: application/json" \
  -d '{"query": "plumbers in lahore"}'
```

**Single Search (GET):**
```bash
curl "http://localhost:3000/api/search?q=plumbers%20in%20lahore"
```

**Multiple Searches:**
```bash
curl -X POST http://localhost:3000/api/search/multiple \
  -H "Content-Type: application/json" \
  -d '{
    "queries": [
      "plumbers in lahore",
      "electricians in karachi"
    ]
  }'
```

**Extract Emails:**
```bash
curl -X POST http://localhost:3000/api/emails \
  -H "Content-Type: application/json" \
  -d '{"url": "example.com"}'
```

**Upload CSV:**
```bash
curl -X POST http://localhost:3000/api/csv/upload-emails \
  -F "csvfile=@websites.csv"
```

### Using JavaScript (fetch)

**Single Search:**
```javascript
const response = await fetch('http://localhost:3000/api/search', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    query: 'plumbers in lahore'
  })
});

const data = await response.json();
console.log(data);
```

**Multiple Searches:**
```javascript
const response = await fetch('http://localhost:3000/api/search/multiple', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    queries: [
      'plumbers in lahore',
      'electricians in karachi',
      'doctors in islamabad'
    ]
  })
});

const data = await response.json();
console.log(data);
```

**Extract Emails:**
```javascript
const response = await fetch('http://localhost:3000/api/emails', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    url: 'example.com',
    maxPages: 50
  })
});

const data = await response.json();
console.log(data.emails);
```

**Upload CSV:**
```javascript
const formData = new FormData();
formData.append('csvfile', fileInput.files[0]);

const response = await fetch('http://localhost:3000/api/csv/upload-emails', {
  method: 'POST',
  body: formData
});

const data = await response.json();
console.log(data);
```

### Using Python (requests)

**Single Search:**
```python
import requests

response = requests.post(
    'http://localhost:3000/api/search',
    json={'query': 'plumbers in lahore'}
)
data = response.json()
print(data)
```

**Extract Emails:**
```python
import requests

response = requests.post(
    'http://localhost:3000/api/emails',
    json={'url': 'example.com'}
)
data = response.json()
print(data['emails'])
```

## State Management

The system automatically tracks API usage and costs in `api_state.json`:

```json
{
  "api_key_1": {
    "totalRequests": 150,
    "textSearchRequests": 50,
    "placeDetailsRequests": 100,
    "cost": 18.5,
    "lastUsed": "2025-12-05T15:58:17.994Z",
    "isActive": true,
    "quotaExceeded": false
  }
}
```

### Auto-Switching Logic

- When an API key's cost reaches $190 (cost threshold), it's automatically marked as unavailable
- The system automatically switches to the next available API key
- If all keys exceed threshold, processing stops with a clear error message
- Cost is calculated in real-time: 
  - Text Search: $32 per 1,000 requests
  - Place Details: $17 per 1,000 requests

### Monthly Reset

At the start of each month, reset all API keys:

```bash
curl -X POST http://localhost:3000/api/state/reset \
  -H "Content-Type: application/json" \
  -d '{"resetAll": true}'
```

## File Structure

```
google-places-api/
├── server.js                 # Main Express server
├── searchPlumbers.js          # Standalone search script
├── package.json              # Dependencies
├── .env                      # Environment variables (not in git)
├── api_state.json            # API usage state (not in git)
├── results/                  # JSON result files
│   ├── plumbers_in_lahore_2025-12-05.json
│   └── ...
├── csv_results/             # CSV files with extracted emails
│   ├── emails_extracted_2025-12-05.csv
│   └── ...
├── uploads/                  # Temporary upload directory
└── services/
    ├── placesService.js      # Google Places API service
    ├── sitemapService.js     # Sitemap and email extraction
    └── stateManager.js       # API state management
```

## Configuration

### Environment Variables

- `GOOGLE_PLACES_API_KEY` - Single API key or comma-separated multiple keys
- `GOOGLE_PLACES_API_KEYS` - Alternative variable name for multiple keys
- `PORT` - Server port (default: 3000)

### Cost Threshold

The cost threshold is set to $190 (configurable in `services/stateManager.js`):
- Prevents exceeding the $200 free quota limit
- Automatically switches to next API key when threshold is reached
- Processing stops if all keys exceed threshold

### File Naming

Each search query creates a unique JSON file:
- Format: `{sanitized_query}_{date}.json`
- Example: `plumbers_in_lahore_2025-12-05.json`
- Special characters are removed, spaces replaced with underscores

## Output Structure

### JSON Result File

Each JSON file contains:

```json
{
  "search_query": "plumbers in lahore",
  "search_date": "2025-12-05T15:58:17.994Z",
  "total_results": 60,
  "results": [
    {
      "place_id": "ChIJo0b4bE8DGTkRhvQbHTkKIbw",
      "id": "ChIJo0b4bE8DGTkRhvQbHTkKIbw",
      "name": "Business Name",
      "address": "Full Address",
      "location": {
        "latitude": 31.5262946,
        "longitude": 74.28344059999999
      },
      "rating": 4.8,
      "user_ratings_total": 114,
      "phone": "0301 5404356",
      "website": "https://example.com",
      "types": ["plumber", "point_of_interest"],
      "business_status": "OPERATIONAL",
      "opening_hours": { ... }
    }
  ]
}
```

### CSV Export

CSV files include all fields from JSON results, flattened with nested objects converted to columns:
- Arrays are converted to semicolon-separated strings
- Nested objects are flattened with underscore separators
- Email column is always placed at the end

## Error Handling

### Common Errors

**No API Keys Configured:**
```json
{
  "success": false,
  "error": "GOOGLE_PLACES_API_KEY or GOOGLE_PLACES_API_KEYS is not set in environment variables"
}
```

**All API Keys Exceeded Quota:**
```json
{
  "success": false,
  "error": "All API keys have reached cost threshold ($190). No available API keys.",
  "api_keys_status": {
    "available": 0,
    "total": 3
  }
}
```

**Invalid Query:**
```json
{
  "success": false,
  "error": "Query parameter is required and must be a non-empty string"
}
```

**Website Column Not Found (CSV Upload):**
```json
{
  "success": false,
  "error": "Website column not found in CSV. Please ensure a column named 'website', 'url', or 'site' exists."
}
```

## Important Notes

### API Requirements

- Uses **Places API (New)** - Make sure this is enabled in Google Cloud Console
- Not compatible with legacy Places API
- API key must have Places API (New) enabled

### Rate Limiting

- 2-second delay between pagination requests (Google requirement)
- 100ms delay between place detail requests
- Sequential processing for multiple queries to avoid rate limits

### Cost Management

- Free quota: $200 per month per API key
- Cost threshold: $190 (stops before exceeding free quota)
- Automatic switching when threshold is reached
- Real-time cost tracking and reporting

### File Management

- Results are saved in `results/` directory
- CSV files are saved in `csv_results/` directory
- State is persisted in `api_state.json`
- All directories are created automatically

### Email Extraction

- Tries common email pages first (contact, about, etc.)
- Falls back to sitemap if common pages don't have emails
- Can crawl websites if sitemap is not available
- Filters out false positives and invalid emails
- Supports obfuscated emails (email [at] domain [dot] com)

### CSV Processing

- Processes 100 websites in parallel
- Updates CSV file after each website is processed
- Can resume from existing CSV file
- Skips already processed rows
- Marks websites as "not_found" if no emails found

### Security

- API keys should be stored in `.env` file (not committed to git)
- File uploads are limited to 50MB
- Only CSV files are accepted for uploads
- Directory traversal protection for file downloads

## Troubleshooting

### Server Won't Start

1. Check if port 3000 is already in use
2. Verify Node.js version (v14 or higher required)
3. Ensure all dependencies are installed: `npm install`
4. Check if `.env` file exists with API key

### No Results Returned

1. Verify API key has Places API (New) enabled
2. Check API key quota in Google Cloud Console
3. Verify query format is correct
4. Check server logs for error messages

### API Key Quota Exceeded

1. Check current state: `GET /api/state`
2. Reset API keys if it's a new month: `POST /api/state/reset`
3. Add more API keys to `.env` file
4. Wait for monthly quota reset

### Email Extraction Not Working

1. Check if website is accessible
2. Verify website has contact pages
3. Check if sitemap exists
4. Increase timeout if website is slow
5. Check server logs for specific errors

## License

ISC

## Author

This project is designed for public use and does not store sensitive credentials in environment variables.
# google-places-api-maps-websites-emails-extractor
# google-places-api-maps-websites-emails-extractor
