import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const username = "jhonatandev01";
const outputDirectory = resolve(process.argv[2] ?? "profile-output");
const token = process.env.GITHUB_TOKEN;
const headers = {
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
};

async function fetchJson(url) {
  const response = await fetch(url, { headers });
  if (!response.ok) {
    throw new Error(`GitHub API request failed (${response.status}): ${url}`);
  }
  return response.json();
}

async function fetchContributions() {
  const response = await fetch(`https://github.com/users/${username}/contributions`);
  if (!response.ok) {
    throw new Error(`Contribution calendar request failed (${response.status})`);
  }

  const html = await response.text();
  const tags = html.match(/<[^>]*class="[^"]*\bContributionCalendar-day\b[^"]*"[^>]*>/g) ?? [];
  const days = tags
    .map((tag) => ({
      date: tag.match(/\bdata-date="([^"]+)"/)?.[1],
      level: Number(tag.match(/\bdata-level="(\d+)"/)?.[1]),
    }))
    .filter((day) => day.date && Number.isInteger(day.level));

  if (days.length === 0) {
    throw new Error("Could not parse contribution days from GitHub's calendar.");
  }
  return days;
}

async function mapWithConcurrency(items, concurrency, callback) {
  const results = new Array(items.length);
  let nextIndex = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    async () => {
      while (nextIndex < items.length) {
        const index = nextIndex++;
        results[index] = await callback(items[index]);
      }
    },
  );
  await Promise.all(workers);
  return results;
}

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function svgDocument(width, height, content) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img">${content}</svg>\n`;
}

function statsSvg(profile, repositories) {
  const stars = repositories.reduce((total, repo) => total + repo.stargazers_count, 0);
  const values = [
    ["Public repositories", profile.public_repos],
    ["Followers", profile.followers],
    ["Stars earned", stars],
    ["Following", profile.following],
  ];
  const rows = values.map(([label, value], index) => {
    const x = index % 2 === 0 ? 32 : 270;
    const y = index < 2 ? 104 : 164;
    return `<text x="${x}" y="${y}" fill="#a9b1d6" font-size="12">${label}</text><text x="${x}" y="${y + 27}" fill="#c0caf5" font-size="22" font-weight="700">${value}</text>`;
  }).join("");

  return svgDocument(495, 208, `
    <rect width="495" height="208" rx="12" fill="#1a1b26" stroke="#414868"/>
    <text x="32" y="46" fill="#7aa2f7" font-size="19" font-weight="700">${escapeXml(username)} · GitHub Stats</text>
    ${rows}
  `);
}

function languagesSvg(languageBytes) {
  const languages = Object.entries(languageBytes).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const total = languages.reduce((sum, [, bytes]) => sum + bytes, 0) || 1;
  const colors = ["#7aa2f7", "#bb9af7", "#9ece6a", "#e0af68", "#f7768e"];
  let x = 28;
  const barWidth = 439;
  const bars = languages.map(([name, bytes], index) => {
    const segmentWidth = (bytes / total) * barWidth;
    const bar = `<rect x="${x.toFixed(2)}" y="70" width="${Math.max(segmentWidth - 3, 0).toFixed(2)}" height="10" rx="5" fill="${colors[index]}"/>`;
    x += segmentWidth;
    return bar;
  }).join("");
  const labels = languages.map(([name, bytes], index) => {
    const col = index % 2;
    const row = Math.floor(index / 2);
    const labelX = col === 0 ? 30 : 270;
    const labelY = 116 + row * 28;
    const percentage = ((bytes / total) * 100).toFixed(1);
    return `<circle cx="${labelX}" cy="${labelY - 4}" r="4" fill="${colors[index]}"/><text x="${labelX + 12}" y="${labelY}" fill="#c0caf5" font-size="12">${escapeXml(name)}</text><text x="${labelX + 205}" y="${labelY}" text-anchor="end" fill="#a9b1d6" font-size="12">${percentage}%</text>`;
  }).join("");

  return svgDocument(495, 208, `
    <rect width="495" height="208" rx="12" fill="#1a1b26" stroke="#414868"/>
    <text x="28" y="42" fill="#7aa2f7" font-size="18" font-weight="700">Top Languages</text>
    ${bars}
    ${labels}
  `);
}

function snakeSvg(days, theme) {
  const colors = theme === "dark"
    ? ["#161b22", "#0e4429", "#006d32", "#26a641", "#39d353"]
    : ["#ebedf0", "#9be9a8", "#40c463", "#30a14e", "#216e39"];
  const dates = days.map((day) => new Date(`${day.date}T00:00:00Z`)).sort((a, b) => a - b);
  const firstSunday = new Date(dates[0]);
  firstSunday.setUTCDate(firstSunday.getUTCDate() - firstSunday.getUTCDay());
  const cell = 12;
  const step = 14;
  const indexedDays = days.map((day) => {
    const date = new Date(`${day.date}T00:00:00Z`);
    const week = Math.floor((date - firstSunday) / (7 * 24 * 60 * 60 * 1000));
    return { ...day, week, weekday: date.getUTCDay() };
  });
  const weekCount = Math.max(...indexedDays.map((day) => day.week)) + 1;
  const width = weekCount * step + 12;
  const height = 7 * step + 36;
  const cells = indexedDays.map(({ level, week, weekday }) =>
    `<rect x="${week * step + 6}" y="${weekday * step + 26}" width="${cell}" height="${cell}" rx="3" fill="${colors[Math.min(level, 4)]}"/>`,
  ).join("");
  const snakePath = `M 12 32 L ${width - 12} 32 L ${width - 12} ${height - 12} L 12 ${height - 12}`;
  const animatedSnake = `<path d="${snakePath}" fill="none" stroke="#7aa2f7" stroke-width="2" stroke-linecap="round" stroke-dasharray="3 8" opacity=".8"><animate attributeName="stroke-dashoffset" from="0" to="-44" dur="3s" repeatCount="indefinite"/></path>`;

  return svgDocument(width, height, `
    <rect width="${width}" height="${height}" rx="10" fill="${theme === "dark" ? "#1a1b26" : "#ffffff"}"/>
    <text x="8" y="17" fill="${theme === "dark" ? "#c0caf5" : "#24292f"}" font-size="11">GitHub contributions · ${new Date().getUTCFullYear()}</text>
    ${cells}
    ${animatedSnake}
  `);
}

function quoteSvg() {
  const quotes = [
    "Build systems that keep working when the network does not.",
    "Make complexity legible; make failure visible.",
    "Reliable software is a habit, not a feature.",
  ];
  const day = Math.floor(Date.now() / 86_400_000);
  const quote = quotes[day % quotes.length];
  return svgDocument(960, 120, `
    <rect width="960" height="120" rx="12" fill="#1a1b26" stroke="#414868"/>
    <text x="36" y="51" fill="#bb9af7" font-size="15">ENGINEERING NOTE</text>
    <text x="36" y="83" fill="#c0caf5" font-size="20">${escapeXml(quote)}</text>
  `);
}

async function main() {
  const profile = await fetchJson(`https://api.github.com/users/${username}`);
  const repositories = [];
  for (let page = 1; ; page += 1) {
    const pageRepos = await fetchJson(
      `https://api.github.com/users/${username}/repos?type=owner&per_page=100&page=${page}`,
    );
    repositories.push(...pageRepos.filter((repo) => !repo.fork));
    if (pageRepos.length < 100) break;
  }

  const languageResults = await mapWithConcurrency(
    repositories,
    6,
    (repo) => fetchJson(repo.languages_url),
  );
  const languageBytes = {};
  for (const languages of languageResults) {
    for (const [language, bytes] of Object.entries(languages)) {
      languageBytes[language] = (languageBytes[language] ?? 0) + bytes;
    }
  }

  const contributions = await fetchContributions();
  await mkdir(outputDirectory, { recursive: true });
  const files = {
    "github-stats.svg": statsSvg(profile, repositories),
    "top-langs.svg": languagesSvg(languageBytes),
    "github-contribution-grid-snake.svg": snakeSvg(contributions, "light"),
    "github-contribution-grid-snake-dark.svg": snakeSvg(contributions, "dark"),
    "dev-quote.svg": quoteSvg(),
  };
  await Promise.all(
    Object.entries(files).map(([name, svg]) =>
      writeFile(resolve(outputDirectory, name), svg, "utf8"),
    ),
  );
  console.log(`Generated ${Object.keys(files).length} SVG files in ${outputDirectory}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
