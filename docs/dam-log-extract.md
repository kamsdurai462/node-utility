# dam-log-extract

Scans AEM publish log files for requests to `/content/dam/dx_eitsalat_ae` and writes a CSV of unique asset paths with hit counts, sorted by most requested.

## Supported log formats

| File pattern | Format |
|---|---|
| `publish_aemaccess_2026-10-*.log.gz` | Apache combined log (plain text) |
| `publish_aemaccess_2026-11-*.log.gz` | Apache combined log (JSON-wrapped `msg` field) |
| `publish_aemrequest_*.log.gz` | AEM request/response pairs |
| `publish_cdn_*.log.gz` | CDN JSON logs |

The script auto-detects the format from the first line — no configuration needed.

## Output

Each log file produces a `.csv` file with the same name in the same folder:

```
publish_aemaccess_2026-10-13.log.gz  →  publish_aemaccess_2026-10-13.csv
```

CSV columns:

```
Path, Hits
```

Rows are sorted by hit count descending (most requested asset first).

## Usage

### Process a single file

```bash
node src/dam-log-extract.js <path-to-file>
```

Supported file types: `.log`, `.log.gz`, `.zip`

```bash
node src/dam-log-extract.js D:\logs\publish_aemaccess_2026-10-13.log.gz
```

### Process all log files in a folder

```bash
node src/dam-log-extract.js <path-to-folder>
```

```bash
node src/dam-log-extract.js D:\logs
```

Finds all `.log` and `.log.gz` files recursively and processes each one.

## Example output

```
Found 84 log file(s) in D:\logs

Processing: publish_aemaccess_2026-10-13.log.gz
  Format detected: access
  Total matches: 125333 | Unique paths: 48 → D:\logs\publish_aemaccess_2026-10-13.csv

Processing: publish_cdn_2026-11-03.log
  Format detected: cdn-json
  Total matches: 3120 | Unique paths: 12 → D:\logs\publish_cdn_2026-11-03.csv

Done.
```
