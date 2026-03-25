const fs = require("fs");
const path = require("path");

// Constants
const INDEX_FILE = "index.ts";
const PACKAGE_JSON_FILE = "package.json";
const SCHEMA_FILE = "schema.yaml";
const IMPORT_REGEX = /from\s+["']([^"']+)["']/;
const REQUIRE_REGEX = /require\s*\(\s*["']([^"']+)["']\s*\)/;
const FUNCTION_ID_REGEX = /\.\.\/([a-f0-9]+)\//;
const EXIT_CODE_ERROR = 1;
const NODE_BUILTINS = new Set([
  "assert", "async_hooks", "buffer", "child_process", "cluster", "console",
  "constants", "crypto", "dgram", "diagnostics_channel", "dns", "domain",
  "events", "fs", "http", "http2", "https", "inspector", "module", "net",
  "os", "path", "perf_hooks", "process", "punycode", "querystring", "readline",
  "repl", "stream", "string_decoder", "sys", "timers", "tls", "trace_events",
  "tty", "url", "util", "v8", "vm", "wasi", "worker_threads", "zlib",
]);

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
 * Extract the base npm package name from an import path.
 * Handles scoped packages (@scope/pkg) and subpath imports (pkg/sub/path).
 * @param {string} importPath - The raw import path
 * @returns {string} The base package name
 */
function getBasePackageName(importPath) {
  if (importPath.startsWith("@")) {
    // Scoped package: @scope/pkg/sub → @scope/pkg
    const parts = importPath.split("/");
    return parts.slice(0, 2).join("/");
  }
  // Regular package: pkg/sub/path → pkg
  return importPath.split("/")[0];
}

/**
 * Check if an import path refers to an npm package (not internal or absolute)
 * @param {string} importPath - The raw import path
 * @returns {boolean}
 */
function isNpmImport(importPath) {
  if (importPath.startsWith(".") || importPath.startsWith("/")) {
    return false;
  }
  // Exclude Node.js built-in modules (with or without node: prefix)
  const name = importPath.startsWith("node:") ? importPath.slice(5) : importPath;
  if (NODE_BUILTINS.has(name.split("/")[0])) {
    return false;
  }
  return true;
}

/**
 * Extract the identifier names bound by an import/require line.
 * Returns empty array for side-effect imports and re-exports (always considered used).
 * @param {string} line - A trimmed import/require line
 * @returns {string[]} Array of identifier names
 */
function extractImportedIdentifiers(line) {
  // Side-effect import: import 'pkg'
  if (/^import\s+['"]/.test(line)) {
    return [];
  }

  // Re-export: export ... from 'pkg'
  if (/^export\s/.test(line)) {
    return [];
  }

  // import * as X from 'pkg'
  const namespaceMatch = line.match(/import\s+\*\s+as\s+(\w+)/);
  if (namespaceMatch) {
    return [namespaceMatch[1]];
  }

  const identifiers = [];

  // Default import: import X from 'pkg' or import X, { ... } from 'pkg'
  const defaultMatch = line.match(/^import\s+(\w+)[\s,]/);
  if (defaultMatch) {
    identifiers.push(defaultMatch[1]);
  }

  // Named imports: { A, B as C, D }
  const braceMatch = line.match(/\{([^}]+)\}/);
  if (braceMatch) {
    for (const name of braceMatch[1].split(",")) {
      const t = name.trim();
      if (!t) continue;
      const asMatch = t.match(/\w+\s+as\s+(\w+)/);
      identifiers.push(asMatch ? asMatch[1] : t);
    }
  }

  // const/let/var X = require('pkg')
  if (!identifiers.length) {
    const requireAssign = line.match(/(?:const|let|var)\s+(\w+)\s*=\s*require/);
    if (requireAssign) {
      return [requireAssign[1]];
    }
    // const/let/var { A, B } = require('pkg')
    const requireDestruct = line.match(/(?:const|let|var)\s*\{([^}]+)\}\s*=\s*require/);
    if (requireDestruct) {
      for (const name of requireDestruct[1].split(",")) {
        const t = name.trim();
        if (!t) continue;
        const colonMatch = t.match(/(\w+)\s*:\s*(\w+)/);
        identifiers.push(colonMatch ? colonMatch[2] : t);
      }
    }
  }

  return identifiers;
}

/**
 * Extract npm package names that are imported AND actually used in an index.ts file.
 * Returns ESM-only and CJS-only sets separately.
 *
 * The distinction matters for dependency resolution in Spica cloud functions:
 * - ESM imports are resolved at build time from the function's own node_modules
 * - CJS require() calls are resolved at runtime from the caller's node_modules,
 *   so the dependency belongs in the caller's package.json, not this function's
 *
 * @param {string} filePath - Path to the index.ts file
 * @returns {{esmOnly: Set<string>, requireOnly: Set<string>}} Used npm packages by type
 */
function extractNpmImports(filePath) {
  const esmOnly = new Set();
  const requireOnly = new Set();

  try {
    const content = fs.readFileSync(filePath, "utf8");
    const lines = content.split("\n");

    // First pass: collect npm imports with their identifiers and type
    const npmImports = [];
    const importLineIndices = new Set();

    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trim();

      // Skip comments
      if (trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*")) {
        continue;
      }

      // Mark all import/require lines for exclusion
      if (trimmed.startsWith("import") || /^(?:const|let|var)\s.*require\s*\(/.test(trimmed)) {
        importLineIndices.add(i);
      }

      let packageName = null;
      let isCjs = false;

      // ES6 import: import ... from 'package'
      if (trimmed.includes("import") && trimmed.includes("from")) {
        const fromMatch = trimmed.match(IMPORT_REGEX);
        if (fromMatch && isNpmImport(fromMatch[1])) {
          packageName = getBasePackageName(fromMatch[1]);
          isCjs = false;
        }
      }

      // CommonJS require: require('package')
      if (!packageName) {
        const requireMatch = trimmed.match(REQUIRE_REGEX);
        if (requireMatch && isNpmImport(requireMatch[1])) {
          packageName = getBasePackageName(requireMatch[1]);
          isCjs = true;
        }
      }

      if (packageName) {
        const identifiers = extractImportedIdentifiers(trimmed);
        npmImports.push({ packageName, identifiers, isCjs });
      }
    }

    // Build code without import lines for usage checking
    const codeWithoutImports = lines
      .filter((_, i) => !importLineIndices.has(i))
      .join("\n");

    // Second pass: only include packages whose identifiers are actually used
    for (const imp of npmImports) {
      if (imp.identifiers.length === 0) {
        // Side-effect import or re-export: always considered used
        if (imp.isCjs) {
          requireOnly.add(imp.packageName);
        } else {
          esmOnly.add(imp.packageName);
        }
        continue;
      }

      const isUsed = imp.identifiers.some((id) => {
        const regex = new RegExp("\\b" + id + "\\b");
        return regex.test(codeWithoutImports);
      });

      if (isUsed) {
        if (imp.isCjs) {
          requireOnly.add(imp.packageName);
        } else {
          esmOnly.add(imp.packageName);
        }
      }
    }
  } catch (error) {
    console.error(`Failed to read ${filePath} for npm imports: ${error.message}`);
  }

  return { esmOnly, requireOnly };
}

/**
 * Read dependency names from a function's package.json
 * @param {string} filePath - Path to the package.json file
 * @returns {Set<string>} Set of dependency names
 */
function readPackageJsonDeps(filePath) {
  try {
    const content = fs.readFileSync(filePath, "utf8");
    const pkg = JSON.parse(content);
    const deps = Object.keys(pkg.dependencies || {});
    // Exclude Node.js built-in modules
    return new Set(deps.filter((d) => !NODE_BUILTINS.has(d)));
  } catch (error) {
    console.error(`Failed to read ${filePath}: ${error.message}`);
    return new Set();
  }
}

/**
 * Read the function name from schema.yaml
 * @param {string} filePath - Path to the schema.yaml file
 * @returns {string|null} The function name or null
 */
function readFunctionName(filePath) {
  try {
    const content = fs.readFileSync(filePath, "utf8");
    const match = content.match(/^name:\s*(.+)$/m);
    return match ? match[1].trim() : null;
  } catch {
    return null;
  }
}

/**
 * Build a map of function IDs to their npm usage (esmOnly + requireOnly)
 * @param {string} functionDir - Base directory containing functions
 * @returns {Map<string, {esmOnly: Set<string>, requireOnly: Set<string>}>}
 */
function buildNpmUsageMap(functionDir) {
  const usageMap = new Map();
  const directories = getFunctionDirectories(functionDir);

  for (const dir of directories) {
    const functionId = path.basename(dir);
    const indexPath = path.join(functionDir, dir, INDEX_FILE);

    if (fs.existsSync(indexPath)) {
      usageMap.set(functionId, extractNpmImports(indexPath));
    }
  }

  return usageMap;
}

/**
 * Recursively collect npm packages used via require() by a function's transitive
 * internal imports. Only CommonJS require() imports count for transitive resolution
 * because ESM imports are resolved at build time from each function's own node_modules,
 * while require() calls resolve at runtime from the caller's node_modules.
 * @param {string} functionId - The function to resolve
 * @param {Map<string, string[]>} internalGraph - Internal dependency graph
 * @param {Map<string, {esmOnly: Set<string>, requireOnly: Set<string>}>} npmUsageMap
 * @param {Set<string>} visited - Already visited functions (prevents infinite loops)
 * @returns {Set<string>} require()-only npm packages from child functions
 */
function getTransitiveRequireImports(functionId, internalGraph, npmUsageMap, visited = new Set()) {
  if (visited.has(functionId)) {
    return new Set();
  }
  visited.add(functionId);

  const result = new Set();

  // Collect require()-only packages from child functions
  const internalDeps = internalGraph.get(functionId) || [];
  for (const depId of internalDeps) {
    // Add this child's requireOnly packages
    const childUsage = npmUsageMap.get(depId);
    if (childUsage) {
      for (const pkg of childUsage.requireOnly) {
        result.add(pkg);
      }
    }

    // Recurse into child's children
    const transitive = getTransitiveRequireImports(depId, internalGraph, npmUsageMap, visited);
    for (const pkg of transitive) {
      result.add(pkg);
    }
  }

  return result;
}

/**
 * Detect npm dependencies listed in package.json but not used directly or transitively
 * @param {string} functionDir - Base directory containing functions
 * @param {Map<string, string[]>} internalGraph - Internal dependency graph
 * @param {Map<string, Set<string>>} npmUsageMap - Direct npm usage per function
 * @returns {Array<{functionId: string, functionName: string|null, unusedDeps: string[]}>}
 */
function detectUnusedDependencies(functionDir, internalGraph, npmUsageMap) {
  const results = [];
  const reverseGraph = buildReverseGraph(internalGraph);
  const directories = getFunctionDirectories(functionDir);

  for (const dir of directories) {
    const functionId = path.basename(dir);
    const pkgPath = path.join(functionDir, dir, PACKAGE_JSON_FILE);

    if (!fs.existsSync(pkgPath)) {
      continue;
    }

    const declared = readPackageJsonDeps(pkgPath);
    if (declared.size === 0) {
      continue;
    }

    const directUsage = npmUsageMap.get(functionId);
    const esmUsed = directUsage ? directUsage.esmOnly : new Set();
    const requireUsed = directUsage ? directUsage.requireOnly : new Set();

    // If no other function imports this one, require() resolves from its own
    // node_modules, so requireOnly deps belong in its own package.json.
    // If callers exist, require() resolves from the caller's node_modules instead.
    const callers = reverseGraph.get(functionId) || [];
    const ownRequireDeps = callers.length === 0 ? requireUsed : new Set();

    // Transitive usage: CJS require() from children must be in this function's package.json
    const transitivelyUsed = getTransitiveRequireImports(functionId, internalGraph, npmUsageMap);

    // Combine direct ESM + own require (if no callers) + transitive CJS
    const used = new Set([...esmUsed, ...ownRequireDeps, ...transitivelyUsed]);
    const unused = [];

    for (const dep of declared) {
      if (!used.has(dep)) {
        unused.push(dep);
      }
    }

    if (unused.length > 0) {
      const schemaPath = path.join(functionDir, dir, SCHEMA_FILE);
      const functionName = readFunctionName(schemaPath);
      results.push({ functionId, functionName, unusedDeps: unused });
    }
  }

  return results;
}

/**
 * Build a reverse dependency graph: for each function, which functions import it
 * @param {Map<string, string[]>} graph - Forward dependency graph
 * @returns {Map<string, string[]>} Reverse graph: functionId -> array of caller IDs
 */
function buildReverseGraph(graph) {
  const reverse = new Map();

  for (const [callerId, deps] of graph) {
    for (const depId of deps) {
      if (!reverse.has(depId)) {
        reverse.set(depId, []);
      }
      reverse.get(depId).push(callerId);
    }
  }

  return reverse;
}

/**
 * Detect missing dependencies: when a function uses require('pkg'),
 * all functions that import it must have 'pkg' in their package.json.
 * @param {string} functionDir - Base directory containing functions
 * @param {Map<string, string[]>} internalGraph - Internal dependency graph
 * @param {Map<string, {esmOnly: Set<string>, requireOnly: Set<string>}>} npmUsageMap
 * @returns {Array<{functionId: string, functionName: string|null, requireSource: string, requireSourceName: string|null, missingDeps: string[]}>}
 */
function detectMissingDependencies(functionDir, internalGraph, npmUsageMap) {
  const results = [];
  const reverseGraph = buildReverseGraph(internalGraph);
  const directories = getFunctionDirectories(functionDir);

  for (const dir of directories) {
    const functionId = path.basename(dir);
    const usage = npmUsageMap.get(functionId);
    if (!usage) {
      continue;
    }

    const pkgPath = path.join(functionDir, dir, PACKAGE_JSON_FILE);
    const declared = fs.existsSync(pkgPath)
      ? readPackageJsonDeps(pkgPath)
      : new Set();

    // Check 1: ESM imports must be in the function's own package.json
    for (const dep of usage.esmOnly) {
      if (!declared.has(dep)) {
        const schemaPath = path.join(functionDir, dir, SCHEMA_FILE);
        const funcName = readFunctionName(schemaPath);
        results.push({
          functionId,
          functionName: funcName,
          requireSource: null,
          requireSourceName: null,
          missingDeps: [dep],
        });
      }
    }

    // Check 2: require() deps must be in callers' package.json
    if (usage.requireOnly.size === 0) {
      continue;
    }

    const callers = reverseGraph.get(functionId) || [];
    if (callers.length === 0) {
      continue;
    }

    const sourceSchemaPath = path.join(functionDir, dir, SCHEMA_FILE);
    const sourceName = readFunctionName(sourceSchemaPath);

    for (const callerId of callers) {
      const callerPkgPath = path.join(functionDir, callerId, PACKAGE_JSON_FILE);
      const callerDeclared = fs.existsSync(callerPkgPath)
        ? readPackageJsonDeps(callerPkgPath)
        : new Set();

      const missing = [];
      for (const dep of usage.requireOnly) {
        if (!callerDeclared.has(dep)) {
          missing.push(dep);
        }
      }

      if (missing.length > 0) {
        const callerSchemaPath = path.join(functionDir, callerId, SCHEMA_FILE);
        const callerName = readFunctionName(callerSchemaPath);
        results.push({
          functionId: callerId,
          functionName: callerName,
          requireSource: functionId,
          requireSourceName: sourceName,
          missingDeps: missing,
        });
      }
    }
  }

  return results;
}

/**
 * Format and display missing dependency results
 * @param {Array<{functionId: string, functionName: string|null, requireSource: string, requireSourceName: string|null, missingDeps: string[]}>} results
 */
function displayMissingDependencies(results) {
  if (results.length === 0) {
    console.log("✅ No missing dependencies detected");
    return;
  }

  const totalMissing = results.reduce((sum, r) => sum + r.missingDeps.length, 0);
  console.error(`\n❌ Found ${totalMissing} missing ${totalMissing === 1 ? 'dependency' : 'dependencies'} in ${results.length} ${results.length === 1 ? 'function' : 'functions'}:\n`);

  results.forEach((result) => {
    const callerLabel = result.functionName
      ? `${result.functionName} (${result.functionId})`
      : result.functionId;
    console.error(`  ${callerLabel}`);
    result.missingDeps.forEach((dep) => {
      if (result.requireSource) {
        const sourceLabel = result.requireSourceName
          ? `${result.requireSourceName} (${result.requireSource})`
          : result.requireSource;
        console.error(`    - ${dep} (required via ${sourceLabel})`);
      } else {
        console.error(`    - ${dep}`);
      }
    });
  });

  console.error("");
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
 * Format and display unused dependency results
 * @param {Array<{functionId: string, functionName: string|null, unusedDeps: string[]}>} results
 */
function displayUnusedDependencies(results) {
  if (results.length === 0) {
    console.log("✅ No unused dependencies detected");
    return;
  }

  const totalUnused = results.reduce((sum, r) => sum + r.unusedDeps.length, 0);
  console.error(`\n❌ Found ${totalUnused} unused ${totalUnused === 1 ? 'dependency' : 'dependencies'} in ${results.length} ${results.length === 1 ? 'function' : 'functions'}:\n`);

  results.forEach((result) => {
    const label = result.functionName
      ? `${result.functionName} (${result.functionId})`
      : result.functionId;
    console.error(`  ${label}`);
    result.unusedDeps.forEach((dep) => {
      console.error(`    - ${dep}`);
    });
  });

  console.error("");
}

/**
 * Main execution function
 */
function main() {
  console.log("=== Spica Dependency Analysis ===\n");

  const functionDir = getFunctionDirectory();
  console.log(`Analyzing functions in: ${functionDir}`);

  const graph = buildDependencyGraph(functionDir);
  console.log(`Found ${graph.size} function(s) to analyze\n`);

  let hasErrors = false;

  // 1. Circular dependency detection
  console.log("--- Circular Dependency Check ---");
  const cycles = detectCircularDependencies(graph);
  displayResults(cycles);
  if (cycles.length > 0) {
    hasErrors = true;
  }

  // 2. Unused dependency detection
  console.log("\n--- Unused Dependency Check ---");
  const npmUsageMap = buildNpmUsageMap(functionDir);
  const unusedResults = detectUnusedDependencies(functionDir, graph, npmUsageMap);
  displayUnusedDependencies(unusedResults);
  if (unusedResults.length > 0) {
    hasErrors = true;
  }

  // 3. Missing dependency detection (require'd in child but missing in caller's package.json)
  console.log("\n--- Missing Dependency Check ---");
  const missingResults = detectMissingDependencies(functionDir, graph, npmUsageMap);
  displayMissingDependencies(missingResults);
  if (missingResults.length > 0) {
    hasErrors = true;
  }

  if (hasErrors) {
    process.exit(EXIT_CODE_ERROR);
  }
}

// Run the analysis
main();
