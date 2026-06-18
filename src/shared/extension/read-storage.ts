export const readStorage = async (key: string, defaultValue?: string): Promise<string> => {
  const result = await chrome.storage.local.get(key);

  const cloudResult = await chrome.storage.sync.get(key);
  console.log(`Retrieved ${key} from cloud:`);
  console.log(cloudResult);

  return ((result?.[key] ?? defaultValue) as string) ?? undefined;
};
