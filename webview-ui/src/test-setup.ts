import "@testing-library/jest-dom/vitest";
import { afterEach } from "vite-plus/test";
import { cleanup } from "@testing-library/react";

// This project does not run vitest in `globals` mode (tests import from vite-plus/test), so RTL's
// auto-cleanup never registers: without this, rendered DOM accumulates across tests in a file and
// later `getByText` queries match earlier renders.
afterEach(cleanup);
