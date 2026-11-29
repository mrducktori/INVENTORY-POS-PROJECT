import { apiCall } from './client.js';

export const getFeatureSwitches = () => apiCall('/features');

export const saveFeatureSwitches = (disabled) =>
  apiCall('/features', { method: 'PUT', body: JSON.stringify({ disabled }) });
