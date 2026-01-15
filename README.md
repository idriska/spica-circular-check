# Spica Circular Dependency Check

GitHub Action to detect and prevent circular dependencies in Spica functions.

## Features

- 🔍 Automatically detects circular dependencies between Spica functions
- 🚫 Fails CI/CD pipeline if circular dependencies are found
- 📊 Provides detailed output of dependency cycles
- ⚙️ Configurable function directory path
- 🚀 Easy to integrate into existing workflows

## Usage

Add this action to your GitHub workflow:

```yaml
name: Circular Dependency Check

on:
  push:
    branches:
      - main
  pull_request:

jobs:
  circular-deps:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Check circular dependencies
        uses: idriska/spica-circular-check@v1.0.1
        with:
          function-dir: './function'  # optional, default ./function
```

## Inputs

| Input | Description | Required | Default |
|-------|-------------|----------|---------|
| `function-dir` | Directory containing Spica functions to analyze | No | `./function` |

## Outputs

| Output | Description |
|--------|-------------|
| `circular-dependencies-found` | Number of circular dependencies detected |
| `has-circular-dependencies` | Whether any circular dependencies were found (true/false) |

## Example Scenarios

### Basic Usage (Default Directory)

```yaml
- name: Check circular dependencies
  uses: idriska/spica-circular-check@v1.0.1
```

### Custom Function Directory

```yaml
- name: Check circular dependencies
  uses: idriska/spica-circular-check@v1.0.1
  with:
    function-dir: './src/functions'
```

### With Output Usage

```yaml
- name: Check circular dependencies
  id: circular-check
  uses: idriska/spica-circular-check@v1.0.1
  
- name: Display results
  if: steps.circular-check.outputs.has-circular-dependencies == 'true'
  run: |
    echo "Found ${{ steps.circular-check.outputs.circular-dependencies-found }} circular dependencies"
```

### Multiple Checks for Different Directories

```yaml
jobs:
  check-dependencies:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      
      - name: Check main functions
        uses: idriska/spica-circular-check@v1.0.1
        with:
          function-dir: './function'
      
      - name: Check util functions
        uses: idriska/spica-circular-check@v1.0.1
        with:
          function-dir: './utils/function'
```

## How It Works

The action analyzes your Spica function directory structure and:

1. Scans all function directories for `index.ts` files
2. Extracts import statements that reference other functions
3. Builds a dependency graph
4. Detects circular dependencies using depth-first search
5. Reports any cycles found and fails the workflow if detected

## What is a Circular Dependency?

A circular dependency occurs when two or more functions depend on each other, creating a cycle:

```
Function A → imports → Function B
Function B → imports → Function C
Function C → imports → Function A  ❌ Circular!
```

Circular dependencies can lead to:
- Difficult to maintain code
- Unpredictable behavior
- Harder debugging
- Potential runtime errors

## License

ISC

## Author

[idriska](https://github.com/idriska)
