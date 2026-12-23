/** The names the server takes for MCP servers (40 at most) and skills (64): lowercase letters, digits and dashes, no dash first. */
export const checkSlug = (name: string, max: number) => name.trim().length <= max && /^[a-z0-9][a-z0-9-]*$/.test(name.trim())
