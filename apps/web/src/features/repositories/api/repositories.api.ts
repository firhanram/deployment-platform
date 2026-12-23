import { request } from "@/lib/http";
import type { Repository } from "../model/repository";

export const fetchRepositories = () => request<Repository[]>("/repositories");
