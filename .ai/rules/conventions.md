# Coding Conventions (TypeScript)

## Naming
`camelCase` for functions/variables. `PascalCase` for types/components/classes. `kebab-case` for filenames. `UPPER_SNAKE_CASE` for constants.

## File structure
- One primary export per file (TS) / one public item per module (Rust/Python/Go)
- Co-locate types with usage (not separate `types/` dir)
- Max 500 lines per file; prefer <200 for RAG chunking
- Group imports: stdlib -> 3rd party -> internal -> relative

## Error handling
- Use typed/custom errors, not bare strings or generic Error
- Document thrown errors in docstrings
- Prefer early return over nested ifs

## Testing
- Test files mirror source: tests/src/feature/test_file.ts -> src/feature/file.ts
- Minimize mocks — prefer real integrations where feasible

## Git
- Conventional commits: feat:, fix:, chore:, docs:, refactor:
- One logical change per commit
