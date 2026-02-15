// joinRoom.js

import * as fs from 'fs';
import puppeteer from 'puppeteer';

// --- CONFIGURATION ---
const TOKEN_FILE = 'plugnmeet_tokens.json';
const BASE_JOIN_URL = 'https://meet.kakhki.ir/';

// CRITICAL FIXES FOR TIMEOUTS AND OVERLOAD:
const MAX_CONCURRENT_AGENTS = 20; // <-- ABSOLUTE MINIMUM FOR STABILITY
const PAGE_TIMEOUT_MS = 9000000; // 90 seconds for page-level actions
const PROTOCOL_TIMEOUT_MS = 9000000; // 3 minutes for low-level protocol comms (CRITICAL)
const LAUNCH_STAGGER_MS = 10000; // 5 seconds delay between starting agents (CRITICAL)

/**
 * Loads tokens from the local JSON file.
 * @returns {string[]} An array of access tokens.
 */
function loadTokens() {
    try {
        const data = fs.readFileSync(TOKEN_FILE, 'utf8');
        return JSON.parse(data);
    } catch (error) {
        console.error(`🔴 Error loading tokens from ${TOKEN_FILE}:`, error.message);
        return [];
    }
}

/**
 * Simulates a single user joining the room and waiting.
 */
async function joinAgent(token, userId, browser) {
    const page = await browser.newPage();
    const shortToken = token.substring(0, 10) + '...'; 
    const joinUrl = `${BASE_JOIN_URL}?access_token=${token}`;
    
    // Selectors for modal handling
    const joinModalSelector = '#startupJoinModal';
    const listenOnlyButtonId = '#listenOnlyJoin';

    console.log(`[User ${userId}] Launching agent to join...`);
    console.log(`[User ${userId}] Meeting URL (Token: ${shortToken}): ${joinUrl}`);
    
    await page.setViewport({ width: 1280, height: 720 });
    
    try {
        // 1. Navigate to the join URL
        await page.goto(joinUrl, { 
            waitUntil: 'domcontentloaded',
            timeout: PAGE_TIMEOUT_MS
        });

        // 2. Handle JOIN MODAL: Wait for modal to appear
        await page.waitForSelector(joinModalSelector, { timeout: PAGE_TIMEOUT_MS });
        
        console.log(`[User ${userId}] Modal detected. Clicking 'Listen only'...`);
        
        // Click the 'Listen only' button
        await page.click(listenOnlyButtonId);

        // 3. CRITICAL: Wait for the modal to disappear (hidden: true)
        await page.waitForSelector(joinModalSelector, { 
            hidden: true, 
            timeout: PAGE_TIMEOUT_MS 
        });
        
        // 4. Optional final check to ensure the main application element is present
        await page.waitForSelector('#plugNmeet-app', { timeout: 60000 });
        
        console.log(`[User ${userId}] Successfully joined the room! Tab will remain open.`);

        return page;

    } catch (error) {
        // Log the failure, close the failed tab, and allow others to proceed
        console.error(`\n🔴 [User ${userId}] Failed to join or load page:`, error.message);
        await page.close();
        return null;
    }
}

/**
 * Main function to orchestrate the joining of all agents.
 */
async function orchestrateAgents() {
    const tokens = loadTokens();
    if (tokens.length === 0) {
        console.log("Exiting due to no tokens found.");
        return;
    }

    console.log(`Found ${tokens.length} tokens. Starting with ${MAX_CONCURRENT_AGENTS} concurrent agents and a ${LAUNCH_STAGGER_MS/1000}s stagger...`);

    // Launch a single browser instance with extended timeouts
    const browser = await puppeteer.launch({ 
        headless: true, 
        timeout: PAGE_TIMEOUT_MS,
        protocolTimeout: PROTOCOL_TIMEOUT_MS, // CRITICAL FIX
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-accelerated-2d-canvas',
            '--no-zygote',
            `--renderer-process-limit=${tokens.length}` 
        ] 
    });

    const activeAgents = [];
    const activeLimit = MAX_CONCURRENT_AGENTS;
    const running = new Set();
    
    // Map tokens to functions that will launch agents
    const launchFunctions = tokens.map((token, index) => async () => {
        const userId = index + 1;
        const page = await joinAgent(token, userId, browser);
        if (page) {
            activeAgents.push(page);
        }
    });

    // Run agents with concurrency limit and stagger
    for (const fn of launchFunctions) {
        // --- CRITICAL FIX: STAGGER DELAY ---
        await new Promise(resolve => setTimeout(resolve, LAUNCH_STAGGER_MS)); 
        
        const p = fn(); 
        running.add(p);
        
        p.finally(() => running.delete(p));

        if (running.size >= activeLimit) {
            // Wait for at least one agent to finish launching before launching more
            await Promise.race(running);
        }
    }

    // Wait for all remaining agents to finish launching
    await Promise.all(running);

    console.log(`\n✅ Orchestration complete. Total active agents: ${activeAgents.length}`);
    console.log(`The script will now wait indefinitely to keep the agents in the room (Ctrl+C to stop).`);
    
    // Keep the Node.js process alive
    return new Promise(() => {}); 
}

// Execute the orchestration
orchestrateAgents().catch(err => {
    console.error("\nFATAL ERROR DURING ORCHESTRATION:", err);
    process.exit(1);
});
