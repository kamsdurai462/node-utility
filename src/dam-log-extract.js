#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const zlib = require('zlib');
const AdmZip = require('adm-zip');
const os = require('os');

const TARGET_PATH = '/content/dam/dx_eitsalat_ae';

// aemaccess: SERVER IP - TIMESTAMP "METHOD PATH HTTP/x" STATUS BYTES "-" "UA"
const ACCESS_RE = /^(\S+) (\S+) \S+ (\d+\/\w+\/\d+:\d+:\d+:\d+ [+-]\d+) "(\w+) (\S+) HTTP\/[\d.]+" (\d+) (\d+) "[^"]*" "(.+)"$/;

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
            resolve(line.includes(' -> ') || line.includes(' <- ') ? 'request' : 'access');
        });
    });
}

async function processAccessLog(logFilePath, outputDir) {
    const csvPath = path.join(outputDir, `${logBaseName(logFilePath)}.csv`);
    const rows = ['Server,IP,Timestamp,Method,Path,Status,Bytes,User-Agent'];
    let matchCount = 0;

    const rl = readline.createInterface({ input: openLogStream(logFilePath), crlfDelay: Infinity });
    for await (const line of rl) {
        if (!line.includes(TARGET_PATH)) continue;
        const m = line.match(ACCESS_RE);
        if (!m) continue;
        const [, server, ip, timestamp, method, reqPath, status, bytes, ua] = m;
        rows.push([server, ip, `"${timestamp}"`, method, `"${reqPath}"`, status, bytes, `"${ua.replace(/"/g, '""')}"`].join(','));
        matchCount++;
    }

    fs.writeFileSync(csvPath, rows.join('\n'), 'utf8');
    console.log(`  ${matchCount} matching entries → ${csvPath}`);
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

async function processLogFile(logFilePath, outputDir) {
    const format = await detectFormat(logFilePath);
    console.log(`  Format detected: ${format}`);
    if (format === 'access') {
        await processAccessLog(logFilePath, outputDir);
    } else {
        await processRequestLog(logFilePath, outputDir);
    }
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

    // .gz — stream directly, no temp dir needed
    if (ext.endsWith('.gz') && !ext.endsWith('.tar.gz')) {
        console.log(`Processing: ${path.basename(inputPath)}`);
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
        console.error('Usage: node src/dam-log-extract.js <path-to-log.gz-or-.zip>');
        process.exit(1);
    }

    if (!fs.existsSync(inputPath)) {
        console.error(`File not found: ${inputPath}`);
        process.exit(1);
    }

    const outputDir = path.dirname(path.resolve(inputPath));
    console.log(`Extracting: ${inputPath}`);

    await extractAndProcess(inputPath, outputDir);
    console.log('Done.');
}

main().catch(err => {
    console.error(err.message);
    process.exit(1);
});
