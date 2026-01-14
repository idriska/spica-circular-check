const fs = require("fs");
const path = require("path");

// Constants
const INDEX_FILE = "index.ts";
const IMPORT_REGEX = /from\s+["']([^"']+)["']/;
const FUNCTION_ID_REGEX = /\.\.\/([a-f0-9]+)\//;
const EXIT_CODE_ERROR = 1;

/**
 * Get the function directory from environment or use default
 */
function getFunctionDirectory() {
  return process.env.INPUT_FUNCTION_DIR || "./function";
}

/**
 * Extract function dependencies from TypeScript file
 * @param {string} filePath - Path to the TypeScript file
 * @returns {string[]} Array of function IDs that are imported
 */
function extractDependencies(filePath) {
  try {
    const content = fs.readFileSync(filePath, "utf8");
    const dependencies = [];

    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      
      if (!trimmed.startsWith("import") || !trimmed.includes("from")) {
        continue;
      }

      const fromMatch = trimmed.match(IMPORT_REGEX);
      if (!fromMatch || !fromMatch[1].startsWith("../")) {
        continue;
      }

      const functionIdMatch = fromMatch[1].match(FUNCTION_ID_REGEX);
      if (functionIdMatch) {
        dependencies.push(functionIdMatch[1]);
      }
    }

    return dependencies;
  } catch (error) {
    console.error(`Failed to read ${filePath}: ${error.message}`);
    return [];
  }
}

/**
 * Get all function directories in the specified path
 * @param {string} functionDir - Base directory containing functions
 * @returns {string[]} Array of directory names
 */
function getFunctionDirectories(functionDir) {
  if (!fs.existsSync(functionDir)) {
    return [];
  }

  return fs.readdirSync(functionDir).filter((item) => {
    const itemPath = path.join(functionDir, item);
    return fs.statSync(itemPath).isDirectory();
  });
}

/**
 * Build dependency graph for all functions
 * @param {string} functionDir - Base directory containing functions
 * @returns {Map<string, string[]>} Map of function IDs to their dependencies
 */
function buildDependencyGraph(functionDir) {
  const graph = new Map();

  if (!fs.existsSync(functionDir)) {
    console.warn(`Directory ${functionDir} does not exist, skipping analysis.`);
    return graph;
  }

  const directories = getFunctionDirectories(functionDir);

  for (const dir of directories) {
    const functionId = path.basename(dir);
    const indexPath = path.join(functionDir, dir, INDEX_FILE);

    if (fs.existsSync(indexPath)) {
      const dependencies = extractDependencies(indexPath);
      graph.set(functionId, dependencies);
    }
  }

  return graph;
}

/**
 * Detect circular dependencies using depth-first search
 * @param {Map<string, string[]>} graph - Dependency graph
 * @returns {string[][]} Array of circular dependency cycles
 */
function detectCircularDependencies(graph) {
  const visited = new Set();
  const recursionStack = new Set();
  const cycles = [];

  function dfs(node, path = []) {
    if (recursionStack.has(node)) {
      const cycleStart = path.indexOf(node);
      const cycle = [...path.slice(cycleStart), node];
      cycles.push(cycle);
      return;
    }

    if (visited.has(node)) {
      return;
    }

    visited.add(node);
    recursionStack.add(node);

    const dependencies = graph.get(node) || [];
    for (const dependency of dependencies) {
      dfs(dependency, [...path, node]);
    }

    recursionStack.delete(node);
  }

  for (const node of graph.keys()) {
    if (!visited.has(node)) {
      dfs(node);
    }
  }

  return cycles;
}

/**
 * Format and display analysis results
 * @param {string[][]} cycles - Array of circular dependency cycles
 */
function displayResults(cycles) {
  if (cycles.length === 0) {
    console.log("✅ No circular dependencies detected");
    return;
  }

  console.error(`\n❌ Found ${cycles.length} circular ${cycles.length === 1 ? 'dependency' : 'dependencies'}:\n`);
  
  cycles.forEach((cycle, index) => {
    console.error(`  ${index + 1}. ${cycle.join(" → ")}`);
  });
  
  console.error("");
}

/**
 * Main execution function
 */
function main() {
  console.log("=== Spica Circular Dependency Analysis ===\n");

  const functionDir = getFunctionDirectory();
  console.log(`Analyzing functions in: ${functionDir}`);

  const graph = buildDependencyGraph(functionDir);
  console.log(`Found ${graph.size} function(s) to analyze\n`);

  const cycles = detectCircularDependencies(graph);
  displayResults(cycles);

  if (cycles.length > 0) {
    process.exit(EXIT_CODE_ERROR);
  }
}

// Run the analysis
main();
