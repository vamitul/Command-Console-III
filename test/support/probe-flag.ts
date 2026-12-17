// The build defines __CC3_PROBE__; unit tests run the sources unbuilt, so set it here.
(globalThis as { __CC3_PROBE__?: boolean }).__CC3_PROBE__ = true;
