import { createHmac } from 'crypto';
import * as fs from 'fs'; // Add this line

import axios from 'axios';
import pLimit from 'p-limit'; // Import the concurrency limiter

// --- CONFIGURATION ---
// !! CRITICAL: VERIFY THIS URL. 404 means this is wrong. 
// It should point to the correct Plug N Meet API gateway.
const PLUGNMEET_API_KEY: string = "APIRfquAVujuo5";
const PLUGNMEET_API_SECRET: string = "XJFPJfv5hnNlBcemWnZk7YC16v3INUTrnvEY";
const BASE_URL: string = "https://meet.kakhki.ir"; // Base domain (without /auth)
const ENDPOINT: string = "/auth/room/getJoinToken";      // Specific API path
const ROOM_ID: string = "2";

const NUM_USERS: number = 320;
const CONCURRENCY_LIMIT: number = 10; // Only 10 requests run simultaneously (reduces ECONNRESET)

// --- UTILITY FUNCTION ---
/**
 * Generates the HMAC SHA256 signature.
 * @param bodyString The raw stringified JSON body of the request.
 * @returns The HMAC signature as a hex string.
 */
function generateSignature(bodyString: string): string {
    return createHmac("sha256", PLUGNMEET_API_SECRET)
        .update(bodyString)
        .digest("hex");
}

// --- MAIN FUNCTION ---
async function generateTokens() {
    console.log(`Starting generation of ${NUM_USERS} join tokens for Room: ${ROOM_ID}`);
    console.log(`Using concurrency limit: ${CONCURRENCY_LIMIT} simultaneous requests.`);

    const tokenList: string[] = [];
    const apiUrl = BASE_URL + ENDPOINT;
    
    // Initialize the concurrency limiter
    const limit = pLimit(CONCURRENCY_LIMIT);
    
    // Array to hold all 1000 limited functions (promises)
    const limitedPromises = [];
    let tokensGenerated = 0;

    for (let i = 1; i <= NUM_USERS; i++) {
        // 1. Create unique payload and stringify it
      
     const userId = `user_${i.toString().padStart(4, '0')}`;
const userName = `Guest User ${i}`;

const payload = {
    room_id: ROOM_ID,
    user_info: {
        user_id: userId,
        // *** CHANGE MADE HERE ***
        name: userName, // Changed from 'user_name' to 'name' to satisfy the validation error
        is_moderator: false,
    },
     metadata: {
            permissions: {
                // Deny mic and camera access
                lock_webcam: true,
                lock_microphone: true, 
                lock_screen_sharing: true,
                // Deny file sharing access
                // Often linked to file/screen sharing
                chat: true,         // Generally leave chat enabled for communication
                private_chat: true, 
                
                // Prevent recording and managing users
                can_record: false,
                can_manage_other_users: false,
                
                // Deny other media and functionality
                // Can be set to false if you want to restrict these too
                // external_link_msg: true,
                // white_board: true,
            }
        }
};
const bodyString = JSON.stringify(payload);
        
        // 2. Generate the required signature
        const signature = generateSignature(bodyString);
 await new Promise(resolve => setTimeout(resolve, 100)); 
        // 3. Define the async function for a single request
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
                    // This logs issues like "can't verify provided information" (if the hash was wrong)
                    console.error(`\n[User ${i}] API Success but failed to generate token (Check Keys/Secret):`, response.data.msg);
                }
            } catch (error: any) {
                console.error(`\n[User ${i}] Request failed for ${userName}:`);
                if (error.response) {
                    // Logs 4xx/5xx errors (e.g., 404, 401, 403)
                    console.error('Status:', error.response.status);
                    console.error('Data:', error.response.data);
                } else {
                    // Logs network errors (e.g., ECONNRESET, ETIMEDOUT, DNS failure)
                    console.error('Error:', error.message);
                    console.error('Details (Full Stack Trace):', error.stack || error);
                }
            }
        };

        // 4. Add the request function to the pool with the concurrency limit
        limitedPromises.push(limit(apiCall));
    }
    
    // Wait for all limited promises to complete
    await Promise.all(limitedPromises);

    console.log(`\n\n--- COMPLETED ---`);
    console.log(`Total tokens successfully generated: ${tokenList.length}.`);
    
    const outputFilename = 'plugnmeet_tokens.json';
    try {
        fs.writeFileSync(outputFilename, JSON.stringify(tokenList, null, 2));
        console.log(`✅ Tokens saved successfully to: ${outputFilename}`);
    } catch (e) {
        console.error(`\n🔴 FAILED to save file:`, e);
    }
    // ----------------------------------------

    if (tokenList.length < NUM_USERS) {
        console.log(`WARNING: ${NUM_USERS - tokenList.length} requests failed. Review the logs above for network/404 errors.`);
    }


    return tokenList;
}

// Execute the function
generateTokens();