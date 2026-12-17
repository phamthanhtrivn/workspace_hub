"use client";

import { useState } from "react";
import { createSingleFlight } from "../single-flight";

/** A component-scoped single-flight lock that survives re-renders. */
export function useSingleFlight() {
  const [singleFlight] = useState(createSingleFlight);

  return singleFlight;
}
