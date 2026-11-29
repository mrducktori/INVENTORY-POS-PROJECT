import { apiCall } from './client.js';

export const getFeatureSwitches = () => apiCall('/features');

// hidden = full map by role ({Admin:[],Staff:[],Custom:[]}); omit to leave unchanged.
export const saveFeatureSwitches = (disabled, hidden) =>
  apiCall('/features', { method: 'PUT', body: JSON.stringify(hidden === undefined ? { disabled } : { disabled, hidden }) });
