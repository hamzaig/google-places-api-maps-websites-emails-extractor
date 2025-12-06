const axios = require('axios');

// Try to load xml2js, but make it optional
let xml2js = null;
try {
  xml2js = require('xml2js');
} catch (error) {
  console.warn('xml2js not installed. Sitemap will be returned as raw XML without parsing.');
}

// Try to load Puppeteer for React/SPA website support
let puppeteer = null;
try {
  puppeteer = require('puppeteer');
} catch (error) {
  console.warn('puppeteer not installed. React/SPA websites may not extract emails properly. Install with: npm install puppeteer');
}

/**
 * Normalize URL - ensure it has protocol
 */
function normalizeUrl(url) {
  if (!url) return null;
  
  url = url.trim();
  
  // Remove trailing slash
  url = url.replace(/\/$/, '');
  
  // Add protocol if missing
  if (!url.match(/^https?:\/\//)) {
    url = 'https://' + url;
  }
  
  return url;
}

/**
 * Extract base URL from a full URL
 */
function getBaseUrl(url) {
  try {
    const urlObj = new URL(url);
    return `${urlObj.protocol}//${urlObj.host}`;
  } catch (error) {
    return null;
  }
}

/**
 * Detect if a website is likely a React/SPA (Single Page Application)
 */
function isLikelyReactSite(htmlContent) {
  if (!htmlContent || typeof htmlContent !== 'string') {
    return false;
  }
  
  const htmlLower = htmlContent.toLowerCase();
  
  // Common React/SPA indicators
  const reactIndicators = [
    'react', 'react-dom', 'reactjs',
    'data-reactroot', 'data-react-helmet',
    'id="root"', 'id="app"', 'id="__next"',
    'next.js', 'gatsby', 'create-react-app',
    'webpack', 'bundle.js', 'chunk.js',
    'react-', 'react/', 'react@',
    // Vue indicators (also SPA)
    'vue.js', 'nuxt.js', 'data-v-',
    // Angular indicators (also SPA)
    'angular', 'ng-', 'ng-app',
    // Other SPA frameworks
    'svelte', 'ember', 'backbone'
  ];
  
  // Check if HTML has minimal content (typical of SPAs)
  const hasMinimalContent = htmlContent.length < 5000 && 
    !htmlContent.includes('<body') || 
    (htmlContent.match(/<script/gi) && htmlContent.match(/<script/gi).length > 3);
  
  // Check for React-specific patterns
  const hasReactPatterns = reactIndicators.some(indicator => 
    htmlLower.includes(indicator)
  );
  
  // Check if most content is in script tags (SPA pattern)
  const scriptContent = (htmlContent.match(/<script[^>]*>[\s\S]*?<\/script>/gi) || []).join('');
  const hasMostlyScripts = scriptContent.length > htmlContent.length * 0.3;
  
  return hasReactPatterns || (hasMinimalContent && hasMostlyScripts);
}

/**
 * Fetch HTML content using Puppeteer (for React/SPA websites)
 */
async function fetchUrlWithPuppeteer(url, timeout = 30000) {
  if (!puppeteer) {
    throw new Error('Puppeteer is not installed. Install with: npm install puppeteer');
  }
  
  let browser = null;
  try {
    browser = await puppeteer.launch({
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-accelerated-2d-canvas',
        '--disable-gpu',
        '--ignore-certificate-errors',
        '--ignore-certificate-errors-spki-list'
      ]
    });
    
    const page = await browser.newPage();
    
    // Ignore certificate errors
    await page.setRequestInterception(true);
    page.on('request', (request) => {
      request.continue();
    });
    
    // Set a reasonable viewport
    await page.setViewport({ width: 1280, height: 720 });
    
    // Set user agent
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
    
    // Navigate to the page and wait for network to be idle
    await page.goto(url, {
      waitUntil: 'networkidle2', // Wait until network is idle (max 2 connections)
      timeout: timeout,
      ignoreHTTPSErrors: true
    });
    
    // Wait longer for any lazy-loaded content and JavaScript execution
    await page.waitForTimeout(5000);
    
    // Get the fully rendered HTML
    const htmlContent = await page.content();
    
    await browser.close();
    return htmlContent;
    
  } catch (error) {
    if (browser) {
      await browser.close().catch(() => {});
    }
    throw new Error(`Puppeteer fetch failed: ${error.message}`);
  }
}

/**
 * Fetch content from URL with timeout
 * Automatically uses Puppeteer for React/SPA websites if available
 */
async function fetchUrl(url, timeout = 10000, options = {}) {
  const { usePuppeteer = null, retryWithPuppeteer = true } = options;
  
  try {
    // First try regular fetch
    const response = await axios.get(url, {
      timeout: timeout,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      },
      maxRedirects: 5,
      validateStatus: function (status) {
        return status >= 200 && status < 400;
      }
    });
    
    const htmlContent = response.data;
    
    // If explicitly requested to use Puppeteer, or if it's likely a React site and Puppeteer is available
    if (usePuppeteer === true || (retryWithPuppeteer && puppeteer && isLikelyReactSite(htmlContent))) {
      try {
        // Retry with Puppeteer for better results
        return await fetchUrlWithPuppeteer(url, Math.max(timeout, 30000));
      } catch (puppeteerError) {
        // If Puppeteer fails, fall back to regular HTML
        console.warn(`Puppeteer fetch failed for ${url}, using regular HTML: ${puppeteerError.message}`);
        return htmlContent;
      }
    }
    
    return htmlContent;
  } catch (error) {
    // If regular fetch fails and Puppeteer is available, try with Puppeteer
    if (retryWithPuppeteer && puppeteer && !usePuppeteer) {
      try {
        console.log(`Regular fetch failed for ${url}, trying with Puppeteer...`);
        return await fetchUrlWithPuppeteer(url, Math.max(timeout, 30000));
      } catch (puppeteerError) {
        // If both fail, throw the original error
        if (error.response) {
          throw new Error(`HTTP ${error.response.status}: ${error.response.statusText}`);
        } else if (error.request) {
          throw new Error('No response from server');
        } else {
          throw new Error(error.message);
        }
      }
    }
    
    // Throw original error if Puppeteer is not available or not requested
    if (error.response) {
      throw new Error(`HTTP ${error.response.status}: ${error.response.statusText}`);
    } else if (error.request) {
      throw new Error('No response from server');
    } else {
      throw new Error(error.message);
    }
  }
}

/**
 * Parse XML sitemap
 */
async function parseSitemap(xmlContent) {
  if (!xml2js) {
    // If xml2js is not available, return null (raw XML will be used)
    return null;
  }
  
  return new Promise((resolve, reject) => {
    xml2js.parseString(xmlContent, { explicitArray: false, mergeAttrs: true }, (err, result) => {
      if (err) {
        reject(new Error('Failed to parse XML: ' + err.message));
      } else {
        resolve(result);
      }
    });
  });
}

/**
 * Extract sitemap URLs from robots.txt
 */
async function getSitemapFromRobots(baseUrl) {
  try {
    const robotsUrl = `${baseUrl}/robots.txt`;
    const robotsContent = await fetchUrl(robotsUrl, 5000);
    
    const sitemapUrls = [];
    const lines = robotsContent.split('\n');
    
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.toLowerCase().startsWith('sitemap:')) {
        const sitemapUrl = trimmed.substring(8).trim();
        if (sitemapUrl) {
          sitemapUrls.push(sitemapUrl);
        }
      }
    }
    
    return sitemapUrls.length > 0 ? sitemapUrls : null;
  } catch (error) {
    // robots.txt not found or not accessible - that's okay
    return null;
  }
}

/**
 * Try to fetch sitemap from common locations
 */
async function findSitemap(baseUrl) {
  const commonPaths = [
    '/sitemap.xml',
    '/sitemap_index.xml',
    '/sitemap-index.xml',
    '/sitemap1.xml',
    '/sitemaps.xml'
  ];
  
  for (const path of commonPaths) {
    try {
      const sitemapUrl = `${baseUrl}${path}`;
      const content = await fetchUrl(sitemapUrl, 5000);
      
      // Check if it's valid XML
      if (content.trim().startsWith('<?xml') || content.trim().startsWith('<')) {
        return {
          url: sitemapUrl,
          content: content
        };
      }
    } catch (error) {
      // Continue to next path
      continue;
    }
  }
  
  return null;
}

/**
 * Extract all links from HTML content
 */
function extractLinksFromHtml(htmlContent, baseUrl) {
  const links = new Set();
  
  if (!htmlContent || typeof htmlContent !== 'string') {
    return Array.from(links);
  }
  
  // Extract href attributes from <a> tags
  const hrefRegex = /<a[^>]+href=["']([^"']+)["'][^>]*>/gi;
  let match;
  
  while ((match = hrefRegex.exec(htmlContent)) !== null) {
    const href = match[1].trim();
    if (!href) {
      continue;
    }
    
    // Skip invalid protocols
    const hrefLower = href.toLowerCase();
    if (hrefLower.startsWith('javascript:') || 
        hrefLower.startsWith('mailto:') || 
        hrefLower.startsWith('tel:') ||
        hrefLower.startsWith('data:') ||
        hrefLower.startsWith('#') ||
        hrefLower === '#' ||
        hrefLower === 'javascript:void(0)') {
      continue;
    }
    
    try {
      // Resolve relative URLs
      const absoluteUrl = new URL(href, baseUrl).href;
      
      // Only add HTTP/HTTPS URLs
      const urlObj = new URL(absoluteUrl);
      if (['http:', 'https:'].includes(urlObj.protocol)) {
        links.add(absoluteUrl);
      }
    } catch (error) {
      // Invalid URL, skip it
      continue;
    }
  }
  
  return Array.from(links);
}

/**
 * Check if URL belongs to the same domain
 */
function isSameDomain(url, baseDomain) {
  try {
    const urlObj = new URL(url);
    const baseObj = new URL(baseDomain);
    return urlObj.hostname === baseObj.hostname;
  } catch (error) {
    return false;
  }
}

/**
 * Normalize URL for comparison (remove fragments, trailing slashes)
 */
function normalizeUrlForComparison(url) {
  try {
    const urlObj = new URL(url);
    // Remove fragment
    urlObj.hash = '';
    // Remove trailing slash from pathname
    let pathname = urlObj.pathname;
    if (pathname !== '/' && pathname.endsWith('/')) {
      pathname = pathname.slice(0, -1);
    }
    urlObj.pathname = pathname;
    return urlObj.href;
  } catch (error) {
    return url;
  }
}

/**
 * Check if URL should be crawled (exclude common non-page URLs)
 */
function shouldCrawlUrl(url) {
  const urlLower = url.toLowerCase();
  
  // Exclude template variables and invalid patterns
  const invalidPatterns = [
    '%7B%7B%7B',  // {{{ (URL encoded)
    '%7B%7B',     // {{ (URL encoded)
    '{{',         // Template variables
    '}}',         // Template variables
    '{data.',     // Template data variables
    '{%',         // Template tags
    '%}',         // Template tags
    'data.url',   // Template variables
    'data.editLink', // Template variables
    'undefined',  // Undefined values
    'null',       // Null values
    'javascript:', // JavaScript protocol
    'void(0)'     // JavaScript void
  ];
  
  for (const pattern of invalidPatterns) {
    if (urlLower.includes(pattern)) {
      return false;
    }
  }
  
  // Exclude common file extensions
  const excludedExtensions = [
    '.pdf', '.jpg', '.jpeg', '.png', '.gif', '.svg', '.ico',
    '.css', '.js', '.json', '.xml', '.zip', '.rar', '.tar', '.gz',
    '.mp4', '.mp3', '.avi', '.mov', '.wmv', '.flv',
    '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx'
  ];
  
  for (const ext of excludedExtensions) {
    if (urlLower.includes(ext)) {
      return false;
    }
  }
  
  // Exclude common non-page paths
  const excludedPaths = [
    '/api/', '/ajax/', '/admin/', '/login', '/logout',
    '/cart', '/checkout', '/search?', 'mailto:', 'tel:', 'javascript:',
    '#', '?print=', '?pdf='
  ];
  
  for (const path of excludedPaths) {
    if (urlLower.includes(path)) {
      return false;
    }
  }
  
  // Check if URL contains valid characters only (no template syntax)
  try {
    const urlObj = new URL(url);
    const pathname = urlObj.pathname;
    
    // Reject if pathname contains suspicious patterns
    if (pathname.includes('{') || pathname.includes('}') || pathname.includes('%7B') || pathname.includes('%7D')) {
      return false;
    }
  } catch (error) {
    // Invalid URL format
    return false;
  }
  
  return true;
}

/**
 * Crawl website to discover all pages
 */
async function crawlWebsite(websiteUrl, options = {}) {
  const {
    maxPages = 100,
    maxDepth = 5,
    timeout = 8000,
    delay = 500 // Delay between requests in ms
  } = options;
  
  const baseUrl = getBaseUrl(websiteUrl);
  if (!baseUrl) {
    throw new Error('Could not extract base URL');
  }
  
  const visitedUrls = new Set();
  const urlsToVisit = [websiteUrl];
  const discoveredUrls = new Set();
  const urlDepths = new Map();
  
  urlDepths.set(websiteUrl, 0);
  discoveredUrls.add(websiteUrl);
  
  let pagesCrawled = 0;
  
  while (urlsToVisit.length > 0 && pagesCrawled < maxPages) {
    const currentUrl = urlsToVisit.shift();
    const currentDepth = urlDepths.get(currentUrl) || 0;
    
    // Skip if already visited or depth exceeded
    const normalizedCurrent = normalizeUrlForComparison(currentUrl);
    if (visitedUrls.has(normalizedCurrent) || currentDepth >= maxDepth) {
      continue;
    }
    
    // Skip if not same domain
    if (!isSameDomain(currentUrl, baseUrl)) {
      continue;
    }
    
    // Skip if URL should not be crawled
    if (!shouldCrawlUrl(currentUrl)) {
      continue;
    }
    
    try {
      console.log(`  📄 Crawling [${pagesCrawled + 1}/${maxPages}] (depth ${currentDepth}): ${currentUrl}`);
      
      const htmlContent = await fetchUrl(currentUrl, timeout);
      visitedUrls.add(normalizedCurrent);
      pagesCrawled++;
      
      // Extract links from this page
      const links = extractLinksFromHtml(htmlContent, currentUrl);
      
      for (const link of links) {
        // Skip if not same domain
        if (!isSameDomain(link, baseUrl)) {
          continue;
        }
        
        // Skip if URL should not be crawled (invalid URLs, file extensions, etc.)
        if (!shouldCrawlUrl(link)) {
          continue;
        }
        
        const normalizedLink = normalizeUrlForComparison(link);
        
        // Only add same-domain URLs to discovered URLs
        if (!discoveredUrls.has(normalizedLink)) {
          discoveredUrls.add(normalizedLink);
          
          // Add to queue if not visited and depth allows
          if (!visitedUrls.has(normalizedLink) && currentDepth < maxDepth - 1) {
            urlsToVisit.push(link);
            urlDepths.set(link, currentDepth + 1);
          }
        }
      }
      
      // Delay between requests to be respectful
      if (delay > 0 && urlsToVisit.length > 0) {
        await new Promise(resolve => setTimeout(resolve, delay));
      }
      
    } catch (error) {
      console.warn(`  ⚠️  Failed to crawl ${currentUrl}: ${error.message}`);
      visitedUrls.add(normalizedCurrent);
      continue;
    }
  }
  
  // Filter final URLs to ensure only same-domain, valid URLs
  const finalUrls = Array.from(discoveredUrls).filter(url => {
    // Must be same domain
    if (!isSameDomain(url, baseUrl)) {
      return false;
    }
    // Must be a valid crawlable URL
    if (!shouldCrawlUrl(url)) {
      return false;
    }
    // Must be a valid HTTP/HTTPS URL
    try {
      const urlObj = new URL(url);
      if (!['http:', 'https:'].includes(urlObj.protocol)) {
        return false;
      }
      return true;
    } catch (error) {
      return false;
    }
  }).sort();
  
  return {
    total_urls_discovered: finalUrls.length,
    total_pages_crawled: pagesCrawled,
    urls: finalUrls,
    base_url: baseUrl,
    crawl_limits: {
      max_pages: maxPages,
      max_depth: maxDepth,
      reached_page_limit: pagesCrawled >= maxPages,
      urls_remaining: urlsToVisit.length
    }
  };
}

/**
 * Main function to get sitemap for a website
 */
async function getWebsiteSitemap(websiteUrl) {
  try {
    // Normalize URL
    const normalizedUrl = normalizeUrl(websiteUrl);
    if (!normalizedUrl) {
      throw new Error('Invalid URL provided');
    }
    
    const baseUrl = getBaseUrl(normalizedUrl);
    if (!baseUrl) {
      throw new Error('Could not extract base URL');
    }
    
    // Strategy 1: Check robots.txt for sitemap reference
    const robotsSitemaps = await getSitemapFromRobots(baseUrl);
    if (robotsSitemaps && robotsSitemaps.length > 0) {
      // Try the first sitemap URL from robots.txt
      try {
        const content = await fetchUrl(robotsSitemaps[0]);
        let parsed = null;
        try {
          parsed = await parseSitemap(content);
        } catch (parseError) {
          // Parsing failed, but we still have the raw content
          console.warn('Failed to parse sitemap XML:', parseError.message);
        }
        return {
          success: true,
          sitemap_url: robotsSitemaps[0],
          sitemap_type: 'from_robots_txt',
          sitemap_content: content,
          parsed_sitemap: parsed,
          all_sitemap_urls: robotsSitemaps
        };
      } catch (error) {
        // If first one fails, continue to common paths
      }
    }
    
    // Strategy 2: Try common sitemap paths
    const sitemapResult = await findSitemap(baseUrl);
    if (sitemapResult) {
      let parsed = null;
      try {
        parsed = await parseSitemap(sitemapResult.content);
      } catch (parseError) {
        // Parsing failed, but we still have the raw content
        console.warn('Failed to parse sitemap XML:', parseError.message);
      }
      return {
        success: true,
        sitemap_url: sitemapResult.url,
        sitemap_type: 'common_path',
        sitemap_content: sitemapResult.content,
        parsed_sitemap: parsed
      };
    }
    
    // No sitemap found
    return {
      success: false,
      message: 'Sitemap not found. Checked robots.txt and common sitemap paths.',
      checked_locations: [
        `${baseUrl}/robots.txt`,
        `${baseUrl}/sitemap.xml`,
        `${baseUrl}/sitemap_index.xml`,
        `${baseUrl}/sitemap-index.xml`
      ]
    };
    
  } catch (error) {
    throw new Error(`Failed to fetch sitemap: ${error.message}`);
  }
}

/**
 * Extract URLs from parsed sitemap XML
 */
function extractUrlsFromParsedSitemap(parsedSitemap) {
  const urls = new Set();
  
  if (!parsedSitemap) {
    return [];
  }
  
  // Handle sitemap index (contains multiple sitemaps)
  if (parsedSitemap.sitemapindex && parsedSitemap.sitemapindex.sitemap) {
    const sitemaps = Array.isArray(parsedSitemap.sitemapindex.sitemap) 
      ? parsedSitemap.sitemapindex.sitemap 
      : [parsedSitemap.sitemapindex.sitemap];
    
    // Return sitemap URLs (will need to fetch them separately)
    return sitemaps.map(s => s.loc).filter(Boolean);
  }
  
  // Handle regular sitemap (contains URLs)
  if (parsedSitemap.urlset && parsedSitemap.urlset.url) {
    const urlEntries = Array.isArray(parsedSitemap.urlset.url)
      ? parsedSitemap.urlset.url
      : [parsedSitemap.urlset.url];
    
    urlEntries.forEach(entry => {
      if (entry.loc) {
        urls.add(entry.loc);
      }
    });
  }
  
  return Array.from(urls);
}

/**
 * Decode HTML entities
 */
function decodeHtmlEntities(text) {
  if (!text) return text;
  
  const entities = {
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'",
    '&nbsp;': ' ',
    '&#64;': '@',
    '&#x40;': '@',
    '&#0040;': '@'
  };
  
  let decoded = text;
  for (const [entity, char] of Object.entries(entities)) {
    decoded = decoded.replace(new RegExp(entity, 'gi'), char);
  }
  
  // Decode numeric entities
  decoded = decoded.replace(/&#(\d+);/g, (match, dec) => {
    return String.fromCharCode(dec);
  });
  
  // Decode hex entities
  decoded = decoded.replace(/&#x([0-9a-f]+);/gi, (match, hex) => {
    return String.fromCharCode(parseInt(hex, 16));
  });
  
  return decoded;
}

/**
 * Deobfuscate email patterns (email [at] domain [dot] com)
 */
function deobfuscateEmail(text) {
  if (!text) return null;
  
  // Pattern: email [at] domain [dot] com
  const atPatterns = ['[at]', '[AT]', '(at)', '(AT)', ' at ', ' AT ', '&#64;', '&#x40;'];
  const dotPatterns = ['[dot]', '[DOT]', '(dot)', '(DOT)', ' dot ', ' DOT ', '&#46;', '&#x2E;'];
  
  let deobfuscated = text.toLowerCase();
  
  // Replace [at] patterns with @
  for (const pattern of atPatterns) {
    deobfuscated = deobfuscated.replace(new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '@');
  }
  
  // Replace [dot] patterns with .
  for (const pattern of dotPatterns) {
    deobfuscated = deobfuscated.replace(new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '.');
  }
  
  // Check if it looks like an email now
  const emailRegex = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}$/;
  if (emailRegex.test(deobfuscated.trim())) {
    return deobfuscated.trim();
  }
  
  return null;
}

/**
 * Validate email address format
 */
function isValidEmail(email) {
  if (!email || typeof email !== 'string') return false;
  
  email = email.toLowerCase().trim();
  
  // Basic email regex
  const emailRegex = /^[a-z0-9]([a-z0-9._-]*[a-z0-9])?@[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/;
  
  if (!emailRegex.test(email)) return false;
  
  // Filter out common false positives
  const falsePositives = [
    'example.com', 'domain.com', 'your-email.com', 'email.com',
    'sentry.io', 'cdn-cgi', 'w3.org', 'schema.org', 'google.com',
    'facebook.com', 'twitter.com', 'linkedin.com', 'github.com',
    'youtube.com', 'instagram.com', 'test.com', 'sample.com'
  ];
  
  const domain = email.split('@')[1];
  if (!domain) return false;
  
  for (const fp of falsePositives) {
    if (domain.includes(fp)) return false;
  }
  
  // Reject if starts with numbers only
  if (/^\d+@/.test(email)) return false;
  
  // Reject IP addresses
  if (/^[0-9.]+@/.test(email)) return false;
  
  // Must have valid domain structure
  const parts = email.split('@');
  if (parts.length !== 2) return false;
  if (parts[0].length === 0 || parts[1].length === 0) return false;
  if (!parts[1].includes('.')) return false;
  
  // Domain must have at least one dot and valid TLD
  const domainParts = parts[1].split('.');
  if (domainParts.length < 2) return false;
  if (domainParts[domainParts.length - 1].length < 2) return false;
  
  return true;
}

/**
 * Extract text content from HTML (remove tags)
 */
function extractTextFromHtml(htmlContent) {
  if (!htmlContent) return '';
  
  // Remove script and style tags completely
  let text = htmlContent.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '');
  text = text.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '');
  
  // Remove HTML comments
  text = text.replace(/<!--[\s\S]*?-->/g, '');
  
  // Replace common HTML entities with spaces
  text = text.replace(/<[^>]+>/g, ' ');
  
  // Normalize whitespace
  text = text.replace(/\s+/g, ' ');
  
  return text;
}

/**
 * Extract emails from JSON data structures (common in React apps)
 */
function extractEmailsFromJson(jsonString) {
  const emails = new Set();
  if (!jsonString || typeof jsonString !== 'string') {
    return [];
  }
  
  try {
    // Try to parse as JSON
    const data = JSON.parse(jsonString);
    
    // Recursively search for email patterns in JSON
    function searchInObject(obj, path = '') {
      if (obj === null || obj === undefined) return;
      
      if (typeof obj === 'string') {
        // Check if string is an email
        const emailRegex = /\b[a-z0-9]([a-z0-9._-]*[a-z0-9])?@[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}\b/gi;
        let match;
        while ((match = emailRegex.exec(obj)) !== null) {
          const email = match[0].toLowerCase().trim();
          if (isValidEmail(email)) {
            emails.add(email);
          }
        }
      } else if (Array.isArray(obj)) {
        obj.forEach((item, index) => {
          searchInObject(item, `${path}[${index}]`);
        });
      } else if (typeof obj === 'object') {
        Object.keys(obj).forEach(key => {
          searchInObject(obj[key], path ? `${path}.${key}` : key);
        });
      }
    }
    
    searchInObject(data);
  } catch (e) {
    // Not valid JSON, try regex on the string itself
    const emailRegex = /\b[a-z0-9]([a-z0-9._-]*[a-z0-9])?@[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}\b/gi;
    let match;
    while ((match = emailRegex.exec(jsonString)) !== null) {
      const email = match[0].toLowerCase().trim();
      if (isValidEmail(email)) {
        emails.add(email);
      }
    }
  }
  
  return Array.from(emails);
}

/**
 * Extract email addresses from HTML content (improved version for React/SPA)
 */
function extractEmailsFromHtml(htmlContent) {
  const emails = new Set();
  
  if (!htmlContent || typeof htmlContent !== 'string') {
    return [];
  }
  
  // Decode HTML entities first
  const decodedContent = decodeHtmlEntities(htmlContent);
  
  // Extract plain text from HTML for better email detection
  const plainText = extractTextFromHtml(decodedContent);
  
  // Pattern 1: Standard email regex (improved - more permissive)
  // This pattern matches emails even if they're not word-bounded (e.g., in href attributes)
  const emailRegex = /[a-z0-9]([a-z0-9._-]*[a-z0-9])?@[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}/gi;
  let match;
  
  // Reset regex lastIndex
  emailRegex.lastIndex = 0;
  
  // Search in decoded HTML (more comprehensive search)
  while ((match = emailRegex.exec(decodedContent)) !== null) {
    const email = match[0].toLowerCase().trim();
    // Remove any trailing punctuation that might have been captured
    const cleanEmail = email.replace(/[.,;:!?)\]}]+$/, '');
    if (isValidEmail(cleanEmail)) {
      emails.add(cleanEmail);
    }
  }
  
  // Reset regex lastIndex
  emailRegex.lastIndex = 0;
  
  // Also search in plain text
  while ((match = emailRegex.exec(plainText)) !== null) {
    const email = match[0].toLowerCase().trim();
    // Remove any trailing punctuation
    const cleanEmail = email.replace(/[.,;:!?)\]}]+$/, '');
    if (isValidEmail(cleanEmail)) {
      emails.add(cleanEmail);
    }
  }
  
  // Pattern 2: Extract from mailto: links (including encoded)
  const mailtoRegex = /mailto:([^"'\s<>?&]+)/gi;
  mailtoRegex.lastIndex = 0;
  while ((match = mailtoRegex.exec(decodedContent)) !== null) {
    let email = match[1].toLowerCase().trim();
    // Remove query parameters and fragments
    email = email.split('?')[0].split('&')[0].split('#')[0];
    // Decode URL encoding
    try {
      email = decodeURIComponent(email);
    } catch (e) {
      // If decode fails, use as is
    }
    
    // Validate email format
    if (email && /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(email)) {
      if (isValidEmail(email)) {
        emails.add(email);
      }
    }
  }
  
  // Pattern 3: Extract from data attributes (React often uses data-* attributes)
  const dataAttrRegex = /data-[a-z-]*email["']?\s*[:=]\s*["']([^"']+@[^"']+)["']/gi;
  dataAttrRegex.lastIndex = 0;
  while ((match = dataAttrRegex.exec(decodedContent)) !== null) {
    const email = match[1].toLowerCase().trim();
    if (isValidEmail(email)) {
      emails.add(email);
    }
  }
  
  // Pattern 4: Extract from JSON data structures (common in React/Next.js)
  // Look for window.__NEXT_DATA__, __NEXT_DATA__, or other JSON data
  const jsonDataPatterns = [
    /window\.__NEXT_DATA__\s*=\s*({[\s\S]*?});/i,
    /__NEXT_DATA__\s*=\s*({[\s\S]*?});/i,
    /<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i,
    /<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/gi,
    /window\.__INITIAL_STATE__\s*=\s*({[\s\S]*?});/i,
    /window\.__APOLLO_STATE__\s*=\s*({[\s\S]*?});/i
  ];
  
  for (const pattern of jsonDataPatterns) {
    pattern.lastIndex = 0;
    while ((match = pattern.exec(htmlContent)) !== null) {
      const jsonData = match[1] || match[0];
      const jsonEmails = extractEmailsFromJson(jsonData);
      jsonEmails.forEach(email => emails.add(email));
    }
  }
  
  // Pattern 5: Extract from all script tags (including inline JSON)
  const scriptEmailRegex = /<script[^>]*>([\s\S]*?)<\/script>/gi;
  let scriptMatch;
  scriptEmailRegex.lastIndex = 0;
  while ((scriptMatch = scriptEmailRegex.exec(htmlContent)) !== null) {
    const scriptContent = scriptMatch[1];
    
    // First, try to extract emails directly from script
    const scriptEmails = scriptContent.match(/\b[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Z|a-z]{2,}\b/g);
    if (scriptEmails) {
      scriptEmails.forEach(email => {
        const cleanEmail = email.toLowerCase().trim();
        if (isValidEmail(cleanEmail)) {
          emails.add(cleanEmail);
        }
      });
    }
    
    // Also try to extract from JSON in script tags
    const jsonEmails = extractEmailsFromJson(scriptContent);
    jsonEmails.forEach(email => emails.add(email));
  }
  
  // Pattern 6: Look for obfuscated emails (email [at] domain [dot] com)
  const obfuscatedPatterns = [
    /([A-Za-z0-9._%+-]+)\s*\[?\(?at\)?\]?\s*([A-Za-z0-9.-]+)\s*\[?\(?dot\)?\]?\s*([A-Za-z]{2,})/gi,
    /([A-Za-z0-9._%+-]+)\s+at\s+([A-Za-z0-9.-]+)\s+dot\s+([A-Za-z]{2,})/gi
  ];
  
  for (const pattern of obfuscatedPatterns) {
    pattern.lastIndex = 0;
    while ((match = pattern.exec(decodedContent)) !== null) {
      const deobfuscated = deobfuscateEmail(match[0]);
      if (deobfuscated) {
        emails.add(deobfuscated);
      }
    }
  }
  
  // Pattern 7: Look in href attributes (even if not mailto:)
  const hrefEmailRegex = /href=["']([^"']*@[^"']*)["']/gi;
  hrefEmailRegex.lastIndex = 0;
  while ((match = hrefEmailRegex.exec(decodedContent)) !== null) {
    const href = match[1];
    const emailMatch = href.match(/([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,})/);
    if (emailMatch) {
      const email = emailMatch[1].toLowerCase().trim();
      if (isValidEmail(email)) {
        emails.add(email);
      }
    }
  }
  
  // Pattern 8: Extract from React component props and state (common patterns)
  const reactPropPatterns = [
    /email["']?\s*[:=]\s*["']([^"']+@[^"']+)["']/gi,
    /contactEmail["']?\s*[:=]\s*["']([^"']+@[^"']+)["']/gi,
    /contact["']?\s*[:=]\s*\{[\s\S]*?email["']?\s*[:=]\s*["']([^"']+@[^"']+)["']/gi
  ];
  
  for (const pattern of reactPropPatterns) {
    pattern.lastIndex = 0;
    while ((match = pattern.exec(decodedContent)) !== null) {
      const email = match[1].toLowerCase().trim();
      if (isValidEmail(email)) {
        emails.add(email);
      }
    }
  }
  
  // Pattern 9: Extract from meta tags (some sites put contact email in meta)
  const metaEmailRegex = /<meta[^>]*(?:content|value)=["']([^"']*@[^"']+)["'][^>]*>/gi;
  metaEmailRegex.lastIndex = 0;
  while ((match = metaEmailRegex.exec(decodedContent)) !== null) {
    const email = match[1].toLowerCase().trim();
    if (isValidEmail(email)) {
      emails.add(email);
    }
  }
  
  return Array.from(emails).sort();
}

/**
 * Extract emails from multiple URLs (parallel processing in batches)
 * Automatically uses Puppeteer for React/SPA websites
 */
async function extractEmailsFromUrls(urls, options = {}) {
  const {
    timeout = 8000,
    delay = 300,
    usePuppeteer = null, // null = auto-detect, true = force, false = never
    retryWithPuppeteer = true,
    batchSize = 50 // Process 50 URLs in parallel at a time
  } = options;
  
  const allEmails = new Set();
  const emailSources = [];
  const errors = [];
  
  // Process URLs in batches of 50
  for (let batchStart = 0; batchStart < urls.length; batchStart += batchSize) {
    const batchEnd = Math.min(batchStart + batchSize, urls.length);
    const batch = urls.slice(batchStart, batchEnd);
    
    console.log(`Processing batch ${Math.floor(batchStart / batchSize) + 1}: ${batchStart + 1}-${batchEnd} of ${urls.length} URLs`);
    
    // Process all URLs in this batch in parallel
    const batchPromises = batch.map(async (url) => {
      try {
        // Use longer timeout for React sites (they need time to render)
        const fetchTimeout = puppeteer && (usePuppeteer !== false) ? Math.max(timeout, 30000) : timeout;
        
        const htmlContent = await fetchUrl(url, fetchTimeout, {
          usePuppeteer: usePuppeteer,
          retryWithPuppeteer: retryWithPuppeteer
        });
        const emails = extractEmailsFromHtml(htmlContent);
        
        if (emails.length > 0) {
          emails.forEach(email => allEmails.add(email));
          return {
            url: url,
            emails_found: emails.length,
            emails: emails
          };
        }
        
        return null;
      } catch (error) {
        errors.push({
          url: url,
          error: error.message
        });
        return null;
      }
    });
    
    // Wait for all URLs in this batch to complete
    const batchResults = await Promise.all(batchPromises);
    
    // Add successful results to emailSources
    batchResults.forEach(result => {
      if (result) {
        emailSources.push(result);
      }
    });
    
    // Small delay between batches (not between individual URLs)
    if (delay > 0 && batchEnd < urls.length) {
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  
  return {
    total_emails: allEmails.size,
    unique_emails: Array.from(allEmails).sort(),
    email_sources: emailSources,
    errors: errors.length > 0 ? errors : undefined
  };
}

/**
 * Filter URLs to only include pages that might contain email addresses
 */
function filterEmailContainingPages(urls) {
  if (!urls || !Array.isArray(urls)) {
    return [];
  }
  
  // Patterns for pages that commonly contain email addresses
  const emailPagePatterns = [
    // Contact pages
    /\/contact/i,
    /\/contact-us/i,
    /\/contactus/i,
    /\/get-in-touch/i,
    /\/reach-us/i,
    /\/connect/i,
    /\/reach-out/i,
    
    // About pages
    /\/about/i,
    /\/about-us/i,
    /\/aboutme/i,
    /\/about-me/i,
    
    // Careers/Jobs pages
    /\/careers/i,
    /\/jobs/i,
    /\/join-us/i,
    /\/hiring/i,
    /\/we-are-hiring/i,
    
    // Support/Help pages
    /\/support/i,
    /\/help/i,
    /\/help-center/i,
    /\/customer-support/i,
    /\/customer-service/i,
    
    // Author/Profile pages
    /\/author/i,
    /\/profile/i,
    /\/bio/i,
    /\/biography/i,
    
    // Press/Media pages
    /\/press/i,
    /\/media/i,
    /\/newsroom/i,
    /\/news/i,
    
    // Directory pages
    /\/directory/i,
    /\/staff-directory/i,
    /\/people-directory/i,
    
    // Company/Info pages
    /\/company/i,
    /\/info/i,
    /\/information/i,
    
    // Legal pages (sometimes have contact info)
    /\/privacy/i,
    /\/terms/i,
    /\/legal/i,
    
    // Main/home page (usually has contact info in footer)
    /^https?:\/\/[^\/]+\/?$/i,
    /\/index/i,
    /\/home/i
  ];
  
  // Filter URLs that match any pattern
  const filteredUrls = urls.filter(url => {
    try {
      const urlObj = new URL(url);
      const pathname = urlObj.pathname.toLowerCase();
      const fullUrl = url.toLowerCase();
      
      // Check if URL matches any pattern
      for (const pattern of emailPagePatterns) {
        if (pattern.test(pathname) || pattern.test(fullUrl)) {
          return true;
        }
      }
      
      return false;
    } catch (error) {
      return false;
    }
  });
  
  return filteredUrls;
}

/**
 * Extract URLs from raw XML sitemap content (regex fallback)
 */
function extractUrlsFromRawXml(xmlContent) {
  const urls = new Set();
  
  if (!xmlContent || typeof xmlContent !== 'string') {
    return [];
  }
  
  // Extract URLs from <loc> tags
  const locRegex = /<loc[^>]*>([^<]+)<\/loc>/gi;
  let match;
  
  while ((match = locRegex.exec(xmlContent)) !== null) {
    const url = match[1].trim();
    if (url) {
      urls.add(url);
    }
  }
  
  return Array.from(urls);
}

/**
 * Get website URLs by crawling (when sitemap is not available)
 */
async function crawlWebsiteUrls(websiteUrl, options = {}) {
  try {
    const normalizedUrl = normalizeUrl(websiteUrl);
    if (!normalizedUrl) {
      throw new Error('Invalid URL provided');
    }
    
    console.log(`\n🕷️  Starting website crawl for: ${normalizedUrl}`);
    const crawlResult = await crawlWebsite(normalizedUrl, options);
    
    return {
      success: true,
      method: 'web_crawling',
      urls: crawlResult.urls,
      total_urls: crawlResult.urls.length
    };
    
  } catch (error) {
    throw new Error(`Failed to crawl website: ${error.message}`);
  }
}

/**
 * Generate common email-containing page URLs with priority order
 */
function generateCommonEmailPages(baseUrl) {
  // Priority order: Most likely to have emails first
  const priorityPaths = [
    // Highest priority - Contact pages
    '/contact',
    '/contact-us',
    '/contactus',
    '/get-in-touch',
    '/reach-us',
    '/connect',
    '/reach-out',
    
    // High priority - Main page (footer usually has contact)
    '',
    '/',
    '/index',
    '/index.html',
    '/home',
    
    // Medium priority - About pages
    '/about',
    '/about-us',
    '/aboutme',
    '/about-me',
    
    // Medium priority - Support/Help
    '/support',
    '/help',
    '/help-center',
    '/customer-support',
    '/customer-service',
    
    // Lower priority - Careers
    '/careers',
    '/jobs',
    '/join-us',
    '/hiring',
    
    // Lower priority - Other pages
    '/company',
    '/info',
    '/information',
    '/press',
    '/media',
    '/newsroom'
  ];
  
  return priorityPaths.map(path => {
    try {
      return new URL(path, baseUrl).href;
    } catch (error) {
      return null;
    }
  }).filter(url => url !== null);
}

/**
 * Get emails from website - tries common pages and sitemap (NO CRAWLING)
 */
async function getWebsiteEmails(websiteUrl, options = {}) {
  try {
    const normalizedUrl = normalizeUrl(websiteUrl);
    if (!normalizedUrl) {
      throw new Error('Invalid URL provided');
    }
    
    const baseUrl = getBaseUrl(normalizedUrl);
    if (!baseUrl) {
      throw new Error('Could not extract base URL');
    }
    
    const {
      timeout = 8000,
      delay = 300
    } = options;
    
    // Step 0: Always check the main page first (highest priority)
    // This ensures we catch emails on the homepage even if they're not on contact pages
    const mainPageResult = await extractEmailsFromUrls([normalizedUrl], { 
      timeout: Math.max(timeout, 30000), // Use longer timeout for main page
      delay: 0,
      usePuppeteer: true // Force Puppeteer for main page to ensure full rendering
    });
    
    if (mainPageResult.total_emails > 0) {
      return {
        success: true,
        method: 'main_page',
        emails: mainPageResult.unique_emails,
        total_emails: mainPageResult.total_emails,
        pages_checked: 1,
        email_sources: mainPageResult.email_sources
      };
    }
    
    // Step 1: Try common email pages (priority order)
    const commonPages = generateCommonEmailPages(baseUrl);
    // Remove the main page from common pages since we already checked it
    const commonPagesFiltered = commonPages.filter(url => {
      try {
        const urlObj = new URL(url);
        const mainUrlObj = new URL(normalizedUrl);
        // Remove if it's the same as main page
        return urlObj.href !== mainUrlObj.href && 
               urlObj.pathname !== mainUrlObj.pathname;
      } catch {
        return true;
      }
    });
    
    const emailResult = await extractEmailsFromUrls(commonPagesFiltered, { timeout, delay });
    
    if (emailResult.total_emails > 0) {
      return {
        success: true,
        method: 'common_pages',
        emails: emailResult.unique_emails,
        total_emails: emailResult.total_emails,
        pages_checked: commonPagesFiltered.length + 1, // +1 for main page
        email_sources: emailResult.email_sources
      };
    }
    
    // Step 2: If no emails from common pages, try sitemap
    const sitemapResult = await getWebsiteSitemap(websiteUrl);
    
    if (sitemapResult.success) {
      // Extract URLs from sitemap
      let urls = [];
      if (sitemapResult.parsed_sitemap) {
        urls = extractUrlsFromParsedSitemap(sitemapResult.parsed_sitemap);
      }
      if (urls.length === 0 && sitemapResult.sitemap_content) {
        urls = extractUrlsFromRawXml(sitemapResult.sitemap_content);
      }
      
      // Filter to same-domain, valid URLs
      const sameDomainUrls = urls.filter(url => {
        if (!isSameDomain(url, baseUrl)) return false;
        if (!shouldCrawlUrl(url)) return false;
        try {
          const urlObj = new URL(url);
          return ['http:', 'https:'].includes(urlObj.protocol);
        } catch (error) {
          return false;
        }
      });
      
      // Filter to email-containing pages (priority pages first)
      const emailPages = filterEmailContainingPages(sameDomainUrls);
      
      if (emailPages.length > 0) {
        const sitemapEmailResult = await extractEmailsFromUrls(emailPages, { timeout, delay });
        
        if (sitemapEmailResult.total_emails > 0) {
          return {
            success: true,
            method: 'sitemap',
            emails: sitemapEmailResult.unique_emails,
            total_emails: sitemapEmailResult.total_emails,
            pages_checked: emailPages.length
          };
        }
      }
    }
    
    // No emails found
    return {
      success: false,
      method: 'common_pages_sitemap',
      emails: [],
      total_emails: 0,
      pages_checked: commonPagesFiltered.length + 1 // +1 for main page
    };
    
  } catch (error) {
    throw new Error(`Failed to get website emails: ${error.message}`);
  }
}

/**
 * Unified function: Get website URLs from sitemap or crawl if not found
 */
async function getWebsiteUrls(websiteUrl, options = {}) {
  try {
    const normalizedUrl = normalizeUrl(websiteUrl);
    if (!normalizedUrl) {
      throw new Error('Invalid URL provided');
    }
    
    const baseUrl = getBaseUrl(normalizedUrl);
    if (!baseUrl) {
      throw new Error('Could not extract base URL');
    }
    
    console.log(`\n🔍 Checking for sitemap: ${normalizedUrl}`);
    
    // Try to get sitemap
    const sitemapResult = await getWebsiteSitemap(websiteUrl);
    
    if (sitemapResult.success) {
      console.log(`✅ Sitemap found: ${sitemapResult.sitemap_url}`);
      
      let urls = [];
      
      // Try to extract URLs from parsed sitemap
      if (sitemapResult.parsed_sitemap) {
        urls = extractUrlsFromParsedSitemap(sitemapResult.parsed_sitemap);
      }
      
      // If no URLs from parsed, try raw XML
      if (urls.length === 0 && sitemapResult.sitemap_content) {
        urls = extractUrlsFromRawXml(sitemapResult.sitemap_content);
      }
      
      // Filter to only same-domain, valid URLs
      const sameDomainUrls = urls.filter(url => {
        // Must be same domain
        if (!isSameDomain(url, baseUrl)) {
          return false;
        }
        // Must be a valid crawlable URL
        if (!shouldCrawlUrl(url)) {
          return false;
        }
        // Must be a valid HTTP/HTTPS URL
        try {
          const urlObj = new URL(url);
          return ['http:', 'https:'].includes(urlObj.protocol);
        } catch (error) {
          return false;
        }
      });
      
      // If we have URLs, filter to only email-containing pages
      if (sameDomainUrls.length > 0) {
        const emailPages = filterEmailContainingPages(sameDomainUrls);
        return {
          success: true,
          method: 'sitemap',
          urls: emailPages.sort(),
          total_urls: emailPages.length,
          sitemap_url: sitemapResult.sitemap_url
        };
      }
      
      // If sitemap index, we might need to fetch child sitemaps
      // For now, if no URLs found, fall through to crawling
      console.log(`⚠️  Sitemap found but no URLs extracted, falling back to crawling...`);
    }
    
    // Sitemap not found or no URLs extracted - crawl the website
    console.log(`📋 Sitemap not found or empty, crawling website...`);
    const crawlResult = await crawlWebsiteUrls(websiteUrl, options);
    
    // Filter to only email-containing pages
    const emailPages = filterEmailContainingPages(crawlResult.urls);
    
    return {
      success: crawlResult.success,
      method: crawlResult.method,
      urls: emailPages.sort(),
      total_urls: emailPages.length
    };
    
  } catch (error) {
    throw new Error(`Failed to get website URLs: ${error.message}`);
  }
}

module.exports = {
  getWebsiteSitemap,
  crawlWebsiteUrls,
  getWebsiteUrls,
  getWebsiteEmails,
  extractEmailsFromUrls,
  normalizeUrl
};

