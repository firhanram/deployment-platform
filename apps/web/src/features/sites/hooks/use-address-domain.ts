import { addressDomain } from "../model/site";

export const useAddressDomain = () => addressDomain(window.location.hostname);
