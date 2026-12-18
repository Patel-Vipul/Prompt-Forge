import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import { createMessage, getMessages} from "../actions"

export async function prefetchedMessages(queryClient:QueryClient, projectId : string) {
    await queryClient.prefetchQuery({
        queryKey : ["messages", projectId],
        queryFn : () => getMessages(projectId),
        staleTime : 10_000
    })
}

export async function useGetMessages(projectId:string) {
    return useQuery({
        queryKey : ["messages", projectId],
        queryFn : () => getMessages(projectId),
        staleTime : 10_000,
        refetchInterval : (query) => {
            return query.state.data?.length ? 5000 : false
        },
        enabled : Boolean(projectId)
    })
}

export async function useCreateMessage(projectId:string) {
    const queryClient = useQueryClient()

    return useMutation({
        mutationFn : (value: string)=> createMessage(value, projectId),
        onSuccess : () => {
            queryClient.invalidateQueries({
                queryKey : ["messages", projectId]
            })
        }
    })
}