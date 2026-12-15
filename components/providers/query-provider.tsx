"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import React from "react";

export default function QueryProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [queryClient] = React.useState(() => new QueryClient(
    {
        defaultOptions : {
            queries : {
                staleTime : 1000 * 60
            }
        }
    }
  ));

  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}
