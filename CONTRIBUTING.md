# Contributing to EISPATCH

Thank you for your interest in **EISPATCH**! Contributions of all kinds—bug fixes, new host adapters, UI/accessibility improvements, language support, and documentation—are warmly welcome.

---

## Let's Build Together

EISPATCH is free and open-source software. You are welcome to use, modify, fork, and distribute it under the MIT License.

If you modify the source code or develop your own version, we kindly ask you to let us know at **framewireio@gmail.com**.

We are not asking for permission, payment, or ownership of your improvements. We simply want to connect with developers, exchange ideas, and grow together.

— The FrameWire Team

---

## Architecture Guidelines

- **Keep `core/` Host-Independent:** Shared discovery normalization, recommendation, graph construction, and prompt compilation live in `core/` and should never import host-specific APIs.
- **Keep Host Adapters Thin:** Place host-specific discovery, hooks, and dispatch bridges under `adapters/<host>/`.
- **Zero-Dependency Core:** Preserve pure Node.js ESM (`>= 20`) and self-contained UI assets with no extra AI subscriptions or external runtime dependencies.
- **Privacy First:** Never expose raw connection URLs, bearer tokens, API keys, or credentials in discovered metadata, tooltips, graphs, or compiled prompts.
- **Honest Capability Controls:** Label capabilities as **advisory** unless an active host-level enforcement hook (`PreToolUse` / `BeforeToolSelection`) deterministically gates execution.

## Local Development & Verification

1. Fork and clone the repository.
2. Make your changes cleanly in a feature branch.
3. Run the end-to-end verification suite and confirm all checks pass:
   ```bash
   node demo/verify-e2e.mjs
   ```
4. To inspect the interactive canvas locally in a browser:
   ```bash
   npm run preview
   # Open http://127.0.0.1:4177 (#theme=dark or #theme=light)
   ```
5. Open a pull request describing what changed and how you verified it.

## License

By contributing, you agree that your contributions will be licensed under the [MIT License](./LICENSE). Notification at **framewireio@gmail.com** is completely voluntary and is not a condition of the license.
