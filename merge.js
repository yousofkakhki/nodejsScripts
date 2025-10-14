// loadTest.js

import * as fs from 'fs';
import { createHmac } from 'crypto';
import puppeteer from 'puppeteer';
import axios from 'axios';
import pLimit from 'p-limit'; 

// --- GENERATION CONFIGURATION ---
const PLUGNMEET_API_KEY = "APIRfquAVujuo5";
const PLUGNMEET_API_SECRET = "XJFPJfv5hnNlBcemWnZk7YC16v3INUTrnvEY";
const BASE_URL = "https://meet.kakhki.ir";
const ENDPOINT = "/auth/room/getJoinToken";
const ROOM_ID = "room1";
const TOKEN_FILE = 'plugnmeet_tokens.json';

const NUM_USERS = 100; // Total users to generate and join
const API_CONCURRENCY_LIMIT = 10; // Max simultaneous API requests

// --- JOINING CONFIGURATION ---
const BASE_JOIN_URL = 'https://meet.kakhki.ir/';

// CRITICAL FIXES FOR TIMEOUTS AND OVERLOAD:
const MAX_CONCURRENT_AGENTS = 100; // <-- Use a low number for client stability
const PAGE_TIMEOUT_MS = 90000; // 90 seconds for page-level actions
const PROTOCOL_TIMEOUT_MS = 180000; // 3 minutes for low-level protocol comms (CRITICAL)
const LAUNCH_STAGGER_MS = 5000; // 5 seconds delay between starting agents (CRITICAL)

// ------------------------------------------------------------------------------------------------

// --- UTILITY FUNCTIONS ---

/**
 * Generates the HMAC SHA256 signature.
 * @param bodyString The raw stringified JSON body of the request.
 * @returns The HMAC signature as a hex string.
 */
function generateSignature(bodyString) {
    return createHmac("sha256", PLUGNMEET_API_SECRET)
        .update(bodyString)
        .digest("hex");
}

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

// ------------------------------------------------------------------------------------------------

// --- PHASE 1: TOKEN GENERATION ---

async function generateTokens() {
    console.log(`\n\n--- PHASE 1: TOKEN GENERATION ---\n`);
    console.log(`Starting generation of ${NUM_USERS} join tokens for Room: ${ROOM_ID}`);

    const tokenList = [];
    const apiUrl = BASE_URL + ENDPOINT;
    
    const limit = pLimit(API_CONCURRENCY_LIMIT);
    const limitedPromises = [];
    let tokensGenerated = 0;

    for (let i = 1; i <= NUM_USERS; i++) {
        const userId = `user_${i.toString().padStart(4, '0')}`;
        const userName = `Guest User ${i}`;

        const payload = {
            room_id: ROOM_ID,
            user_info: {
                user_id: userId,
                name: userName, 
                is_moderator: false,
            },
            metadata: {
                permissions: {
                    lock_webcam: true,
                    lock_microphone: true, 
                    lock_screen_sharing: true,
                    chat: true,         
                    private_chat: true, 
                    can_record: false,
                    can_manage_other_users: false,
                }
            }
        };
        const bodyString = JSON.stringify(payload);
        const signature = generateSignature(bodyString);
        await new Promise(resolve => setTimeout(resolve, 100)); // Stagger API calls
        
        const apiCall = async () => {
            try {
                const response = await axios.post(apiUrl, bodyString, {
                    headers: {
                        'Content-Type': 'application/json',
                        'API-KEY': PLUGNMEET_API_KEY,
                        'HASH-SIGNATURE': signature,
                    }
                });
                
                if (response.data.token) {
                    tokenList.push(response.data.token);
                    tokensGenerated++;
                    process.stdout.write(`\rTokens generated: ${tokensGenerated}/${NUM_USERS}`);
                } else {
                    console.error(`\n[User ${i}] API Success but failed to generate token:`, response.data.msg);
                }
            } catch (error) {
                console.error(`\n[User ${i}] Request failed for ${userName}:`, error.message);
            }
        };

        limitedPromises.push(limit(apiCall));
    }
    
    await Promise.all(limitedPromises);

    console.log(`\n\n--- GENERATION COMPLETE ---`);
    console.log(`Total tokens successfully generated: ${tokenList.length}.`);
    
    try {
        fs.writeFileSync(TOKEN_FILE, JSON.stringify(tokenList, null, 2));
        console.log(`✅ Tokens saved successfully to: ${TOKEN_FILE}`);
        return true;
    } catch (e) {
        console.error(`\n🔴 FAILED to save file:`, e);
        return false;
    }
}

// ------------------------------------------------------------------------------------------------

// --- PHASE 2: AGENT JOINING (PUPPETEER) ---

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
        
        // 4. Final check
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

    console.log(`\n\n--- PHASE 2: AGENT JOINING ---\n`);
    console.log(`Found ${tokens.length} tokens. Starting with ${MAX_CONCURRENT_AGENTS} concurrent agents and a ${LAUNCH_STAGGER_MS/1000}s stagger.`);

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

// ------------------------------------------------------------------------------------------------

// --- EXECUTION SEQUENCE ---

generateTokens()
    .then(success => {
        if (success) {
            console.log("\nStarting the agent orchestration now...");
            return orchestrateAgents();
        } else {
            console.log("Token generation failed. Aborting agent joining.");
        }
    })
    .catch(err => {
        console.error("\nFATAL ERROR DURING EXECUTION SEQUENCE:", err);
        process.exit(1);
    });