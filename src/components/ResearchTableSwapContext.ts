import { createContext } from "react";

export const ResearchTableSwapContext = createContext<{ rows: boolean; columns: boolean } | null>(null);
