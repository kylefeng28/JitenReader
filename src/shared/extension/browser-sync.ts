// export const writeStorage = (key: string, value: string): Promise<void> =>
//   chrome.storage.local.set({ [key]: value });
export const writeStorageSync = async (key: string): Promise<void> => {
  const value = await chrome.storage.local.get(key);
  await chrome.storage.sync.set({ [key]: value });
  console.log('Settings successfully synced to cloud!');
};
