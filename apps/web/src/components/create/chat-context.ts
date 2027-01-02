import { createContext } from "react";

/** True inside the Create chat: what is typed goes in the one box at the bottom, so panels do not show their own. */
export const InChat = createContext(false);
