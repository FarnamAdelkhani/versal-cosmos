# Contributing

Issues and pull requests are welcome. Before opening one:

1. Run `npm test`, and `npm run test:browser` if you changed the engine, renderer or app.
2. If you changed the kernel, run the CMake tests, then C synthesis and co-simulation if you have Vitis.
3. Run the generators in `scripts/` if you changed their inputs, and commit the results.

Keep performance figures traceable. State whether a number was measured, reported by synthesis, reported after routing, or projected by a model, and include the machine or tool version. Changes that loosen a test tolerance need a reason in [docs/physics.md](docs/physics.md).

The project uses no npm packages. Please keep it that way unless there is a strong case. Contributions are accepted under Apache-2.0.
