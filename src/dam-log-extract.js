#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const zlib = require('zlib');
const AdmZip = require('adm-zip');
const os = require('os');

const TARGET_PATH = '/content/dam/dx_eitsalat_ae';

// aemaccess: SERVER IP - TIMESTAMP "METHOD PATH HTTP/x" STATUS BYTES "-" "UA" [requestid:...](optional)
// bytes can be "-" for redirects
const ACCESS_RE = /^(\S+) (\S+) \S+ (\d+\/\w+\/\d+:\d+:\d+:\d+ [+-]\d+) "(\w+) (\S+) HTTP\/[\d.]+" (\d+) (\d+|-) "[^"]*" "(.+?)"(?: \[[^\]]+\])*$/;

// aemrequest: TIMESTAMP [REQID] -> METHOD PATH HTTP/x [SERVER]
const REQUEST_RE = /^(\d+\/\w+\/\d+:\d+:\d+:\d+ [+-]\d+) \[(\d+)\] -> (\w+) (\S+) HTTP\/[\d.]+ \[([^\]]+)\]/;
// aemrequest response: TIMESTAMP [REQID] <- STATUS CONTENT-TYPE DURATION [SERVER]
const RESPONSE_RE = /^(\d+\/\w+\/\d+:\d+:\d+:\d+ [+-]\d+) \[(\d+)\] <- (\d+) (.+?) (\d+ms) \[([^\]]+)\]$/;

function openLogStream(filePath) {
    const raw = fs.createReadStream(filePath);
    return filePath.endsWith('.gz') ? raw.pipe(zlib.createGunzip()) : raw;
}

function logBaseName(filePath) {
    let name = path.basename(filePath);
    if (name.endsWith('.gz')) name = name.slice(0, -3);
    if (name.endsWith('.log')) name = name.slice(0, -4);
    return name;
}

async function detectFormat(logFilePath) {
    return new Promise((resolve) => {
        const rl = readline.createInterface({ input: openLogStream(logFilePath), crlfDelay: Infinity });
        rl.once('line', line => {
            rl.close();
            if (line.includes(' -> ') || line.includes(' <- ')) return resolve('request');
            if (line.trimStart().startsWith('{')) {
                try {
                    const obj = JSON.parse(line);
                    if (obj.msg) return resolve('access-json');   // aemaccess JSON wrapper
                    if (obj.url) return resolve('cdn-json');      // CDN JSON
                } catch {}
            }
            resolve('access');
        });
    });
}

async function processAccessLog(logFilePath, outputDir) {
    const csvPath = path.join(outputDir, `${logBaseName(logFilePath)}.csv`);
    const pathHits = new Map();
    let totalMatches = 0;

    const rl = readline.createInterface({ input: openLogStream(logFilePath), crlfDelay: Infinity });
    for await (const line of rl) {
        if (!line.includes(TARGET_PATH)) continue;
        const m = line.match(ACCESS_RE);
        if (!m) continue;
        const reqPath = m[5];
        pathHits.set(reqPath, (pathHits.get(reqPath) || 0) + 1);
        totalMatches++;
    }

    const rows = ['Path,Hits'];
    [...pathHits.entries()]
        .sort((a, b) => b[1] - a[1])
        .forEach(([p, hits]) => rows.push(`"${p}",${hits}`));

    fs.writeFileSync(csvPath, rows.join('\n'), 'utf8');
    console.log(`  Total matches: ${totalMatches} | Unique paths: ${pathHits.size} → ${csvPath}`);
}

async function collectResponses(logFilePath) {
    const responses = new Map();
    const rl = readline.createInterface({ input: openLogStream(logFilePath), crlfDelay: Infinity });
    for await (const line of rl) {
        const m = line.match(RESPONSE_RE);
        if (m) {
            const [, , reqId, status, contentType, duration] = m;
            responses.set(reqId, { status, contentType, duration });
        }
    }
    return responses;
}

async function processRequestLog(logFilePath, outputDir) {
    const csvPath = path.join(outputDir, `${logBaseName(logFilePath)}.csv`);
    const responses = await collectResponses(logFilePath);
    const rows = ['Timestamp,Request ID,Method,Path,Status,Content-Type,Duration,Server'];
    let matchCount = 0;

    const rl = readline.createInterface({ input: openLogStream(logFilePath), crlfDelay: Infinity });
    for await (const line of rl) {
        if (!line.includes(TARGET_PATH)) continue;
        const m = line.match(REQUEST_RE);
        if (!m) continue;
        const [, timestamp, reqId, method, reqPath, server] = m;
        const resp = responses.get(reqId) || { status: '', contentType: '', duration: '' };
        rows.push([`"${timestamp}"`, `"${reqId}"`, method, `"${reqPath}"`, resp.status, `"${resp.contentType}"`, resp.duration, server].join(','));
        matchCount++;
    }

    fs.writeFileSync(csvPath, rows.join('\n'), 'utf8');
    console.log(`  ${matchCount} matching entries → ${csvPath}`);
}

async function processAccessJsonLog(logFilePath, outputDir) {
    const csvPath = path.join(outputDir, `${logBaseName(logFilePath)}.csv`);
    const pathHits = new Map();
    let totalMatches = 0;

    const rl = readline.createInterface({ input: openLogStream(logFilePath), crlfDelay: Infinity });
    for await (const line of rl) {
        if (!line.includes(TARGET_PATH)) continue;
        let msg;
        try { msg = JSON.parse(line).msg; } catch { continue; }
        if (!msg) continue;
        const m = msg.match(ACCESS_RE);
        if (!m) continue;
        const reqPath = m[5];
        pathHits.set(reqPath, (pathHits.get(reqPath) || 0) + 1);
        totalMatches++;
    }

    const rows = ['Path,Hits'];
    [...pathHits.entries()]
        .sort((a, b) => b[1] - a[1])
        .forEach(([p, hits]) => rows.push(`"${p}",${hits}`));

    fs.writeFileSync(csvPath, rows.join('\n'), 'utf8');
    console.log(`  Total matches: ${totalMatches} | Unique paths: ${pathHits.size} → ${csvPath}`);
}

async function processCdnLog(logFilePath, outputDir) {
    const csvPath = path.join(outputDir, `${logBaseName(logFilePath)}.csv`);
    const pathHits = new Map();
    let totalMatches = 0;

    const rl = readline.createInterface({ input: openLogStream(logFilePath), crlfDelay: Infinity });
    for await (const line of rl) {
        if (!line.includes(TARGET_PATH)) continue;
        let obj;
        try { obj = JSON.parse(line); } catch { continue; }
        const url = obj.url;
        if (!url || !url.includes(TARGET_PATH)) continue;
        // strip query string for grouping
        const cleanUrl = url.includes('?') ? url.slice(0, url.indexOf('?')) : url;
        pathHits.set(cleanUrl, (pathHits.get(cleanUrl) || 0) + 1);
        totalMatches++;
    }

    const rows = ['Path,Hits'];
    [...pathHits.entries()]
        .sort((a, b) => b[1] - a[1])
        .forEach(([p, hits]) => rows.push(`"${p}",${hits}`));

    fs.writeFileSync(csvPath, rows.join('\n'), 'utf8');
    console.log(`  Total matches: ${totalMatches} | Unique paths: ${pathHits.size} → ${csvPath}`);
}

async function processLogFile(logFilePath, outputDir) {
    const format = await detectFormat(logFilePath);
    console.log(`  Format detected: ${format}`);
    if (format === 'access')      await processAccessLog(logFilePath, outputDir);
    else if (format === 'access-json') await processAccessJsonLog(logFilePath, outputDir);
    else if (format === 'cdn-json')    await processCdnLog(logFilePath, outputDir);
    else                               await processRequestLog(logFilePath, outputDir);
}

function findLogFiles(dir) {
    const results = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            results.push(...findLogFiles(full));
        } else if (entry.name.endsWith('.log') || entry.name.endsWith('.log.gz')) {
            results.push(full);
        }
    }
    return results;
}

async function extractAndProcess(inputPath, outputDir) {
    const ext = inputPath.toLowerCase();

    // plain .log — read directly
    if (ext.endsWith('.log')) {
        await processLogFile(inputPath, outputDir);
        return;
    }

    // .gz — stream directly through gunzip, no temp dir needed
    if (ext.endsWith('.gz') && !ext.endsWith('.tar.gz')) {
        await processLogFile(inputPath, outputDir);
        return;
    }

    // .zip — extract to temp dir then process each log inside
    const tmpDir = path.join(os.tmpdir(), `aem-log-${Date.now()}`);
    try {
        const zip = new AdmZip(inputPath);
        zip.extractAllTo(tmpDir, true);

        const logFiles = findLogFiles(tmpDir);
        if (logFiles.length === 0) {
            console.error('No .log files found inside the zip.');
            process.exit(1);
        }

        console.log(`Found ${logFiles.length} log file(s)`);
        for (const logFile of logFiles) {
            console.log(`Processing: ${path.basename(logFile)}`);
            await processLogFile(logFile, outputDir);
        }
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
}

async function main() {
    const inputPath = process.argv[2];

    if (!inputPath) {
        console.error('Usage: node src/dam-log-extract.js <file.log.gz|file.zip|folder>');
        process.exit(1);
    }

    if (!fs.existsSync(inputPath)) {
        console.error(`Path not found: ${inputPath}`);
        process.exit(1);
    }

    const resolved = path.resolve(inputPath);
    const stat = fs.statSync(resolved);

    if (stat.isDirectory()) {
        const logFiles = findLogFiles(resolved);
        if (logFiles.length === 0) {
            console.error('No .log or .log.gz files found in folder.');
            process.exit(1);
        }
        console.log(`Found ${logFiles.length} log file(s) in ${resolved}`);
        for (const logFile of logFiles) {
            console.log(`\nProcessing: ${path.basename(logFile)}`);
            await extractAndProcess(logFile, resolved);
        }
    } else {
        const outputDir = path.dirname(resolved);
        console.log(`Processing: ${path.basename(resolved)}`);
        await extractAndProcess(resolved, outputDir);
    }

    console.log('\nDone.');
}

main().catch(err => {
    console.error(err.message);
    process.exit(1);
});
