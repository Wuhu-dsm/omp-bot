export type ToolInventorySession = {
  getAllToolNames(): string[];
  getActiveToolNames(): string[];
  getEnabledToolNames(): string[];
  getMountedToolCommandNames(): string[];
};

export function toolInventory(session: ToolInventorySession) {
  return {
    registered: session.getAllToolNames(),
    active: session.getActiveToolNames(),
    enabled: session.getEnabledToolNames(),
    mounted: session.getMountedToolCommandNames(),
  };
}
