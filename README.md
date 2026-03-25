# Spica Dependency Check

GitHub Action to analyze Spica function dependencies and fail CI when dependency issues are detected.

## Features

- Detects circular dependencies between Spica functions
- Detects unused npm dependencies in each function's package.json
- Detects missing npm dependencies (including caller-side requirements for child require() usage)
- Supports configurable function directory path
- Fails pipeline with non-zero exit code when any issue is found

## Usage

Add this action to your GitHub workflow:

```yaml
name: Spica Dependency Check

on:
  push:
    branches:
      - main
  pull_request:

jobs:
  dependency-check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Run dependency analysis
        uses: idriska/spica-circular-check@v2.0.0
        with:
          function-dir: "./function" # optional, default ./function
```

## Inputs

| Input | Description | Required | Default |
|-------|-------------|----------|---------|
| function-dir | Directory containing Spica functions to analyze | No | ./function |

## Behavior

The action runs three checks:

1. Circular Dependency Check
2. Unused Dependency Check
3. Missing Dependency Check

If at least one issue is found, the action exits with code 1 and fails the workflow.

## Example Scenarios

### Basic Usage (Default Directory)

```yaml
- name: Run dependency analysis
  uses: idriska/spica-circular-check@v2.0.0
```

### Custom Function Directory

```yaml
- name: Run dependency analysis
  uses: idriska/spica-circular-check@v2.0.0
  with:
    function-dir: "./src/functions"
```

### Multiple Directories

```yaml
jobs:
  check-dependencies:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Check app functions
        uses: idriska/spica-circular-check@v2.0.0
        with:
          function-dir: "./function"

      - name: Check utility functions
        uses: idriska/spica-circular-check@v2.0.0
        with:
          function-dir: "./utils/function"
```

## How It Works

The action analyzes your Spica function directory and:

1. Scans function folders for index.ts files
2. Builds an internal function dependency graph
3. Parses npm imports and require() usage
4. Compares runtime/build-time usage with declared package.json dependencies
5. Prints detailed findings and fails when violations exist

## Notes

- This action currently reports findings through logs and exit code.
- Design your workflow to rely on pass/fail status rather than step outputs.

## License

ISC

## Author

[idriska](https://github.com/idriska)
