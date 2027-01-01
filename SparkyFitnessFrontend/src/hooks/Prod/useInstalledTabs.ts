import { createContext, useContext } from 'react';
export const WorkbenchFeatures = createContext<readonly string[] | null>(null);
export function useInstalledTabs<T extends { id: string }>(tabs: readonly T[]) {
  const available = useContext(WorkbenchFeatures);
  return available === null
    ? tabs
    : tabs.filter((tab) => available.includes(tab.id));
}
