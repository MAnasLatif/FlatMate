/** Any value JSON can hold, as the API returns in activity and history details. */
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];
