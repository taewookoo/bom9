export type Account = {
  id: string;
  email: string;
  name: string;
  picture: string;
  owner: boolean;
  analyzeLeft: number | null;
  analyzeLimit: number;
  pendingRequests: number;
};
