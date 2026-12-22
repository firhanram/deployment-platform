import { Store } from "@tanstack/react-store";

export const siteSearchStore = new Store("");

export const setSiteSearch = (search: string) =>
  siteSearchStore.setState(() => search);
