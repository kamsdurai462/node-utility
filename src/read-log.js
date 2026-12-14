const fs = require("fs");
const readline = require("readline");

const LOG_FILE = "C:\\Users\\kamsd\\Downloads\\publish_cdn_2026-10-31.log\\publish_cdn_2026-10-31.log";
const OUTPUT_CSV = "C:\\Users\\kamsd\\Downloads\\publish_cdn_2026-10-31.log\\publish_cdn_2026-10-31-asset-usage.csv";

const assetCounts = new Map();

async function processLogFile() {
    const fileStream = fs.createReadStream(LOG_FILE);

    const rl = readline.createInterface({
        input: fileStream,
        crlfDelay: Infinity
    });

    const assetRegex = /\/content\/dam\/[^\s"]+/g;

    let totalLines = 0;
    let assetRequests = 0;

    for await (const line of rl) {
        totalLines++;

        const matches = line.match(assetRegex);

        if (!matches) {
            continue;
        }

        matches.forEach((assetPath) => {

            let cleanPath = assetPath;

            // Remove query strings
            const qIndex = cleanPath.indexOf("?");
            if (qIndex > -1) {
                cleanPath = cleanPath.substring(0, qIndex);
            }

            cleanPath = cleanPath.trim();

            assetCounts.set(
                cleanPath,
                (assetCounts.get(cleanPath) || 0) + 1
            );

            assetRequests++;
        });
    }

    exportCsv();

    console.log(`Processed Lines : ${totalLines}`);
    console.log(`Asset Requests  : ${assetRequests}`);
    console.log(`Unique Assets   : ${assetCounts.size}`);
}

function exportCsv() {

    const rows = [
        "Asset Path,Hits"
    ];

    const sortedAssets = [...assetCounts.entries()]
        .sort((a, b) => b[1] - a[1]);

    sortedAssets.forEach(([path, hits]) => {
        rows.push(`"${path}",${hits}`);
    });

    fs.writeFileSync(
        OUTPUT_CSV,
        rows.join("\n"),
        "utf8"
    );

    console.log(`CSV generated: ${OUTPUT_CSV}`);
}

processLogFile().catch(console.error);