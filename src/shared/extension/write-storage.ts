// export const writeStorage = (key: string, value: string): Promise<void> =>
//   chrome.storage.local.set({ [key]: value });
export const writeStorage = async (key: string, value: string): Promise<void> => {
  await chrome.storage.local.set({ [key]: value });
  console.log('Settings successfully synced to local!');
  await chrome.storage.sync.set({ [key]: value });
  console.log('Settings successfully synced to cloud!');
};
