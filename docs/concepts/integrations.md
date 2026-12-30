# Business integrations

A connector describes how to reach a system. A connection refers to an authorised account or environment. A tool names one operation. A grant says who may use it and on which resources.

Proposed methods: HTTP APIs, MCP, constrained CLI commands, application-defined functions and browser automation where no suitable supported interface exists. A TypeScript or Python SDK is how a developer builds with Nate, not a transport. Prefer examples over prebuilt vendor connectors initially.

Each operation needs an input contract, credential source, read/write classification, permission and approval checks, timeout, retry rules, verification and a safe execution record. Test connectivity without mutating business data. If a write may have succeeded before the reply was lost, reconcile before considering a retry.
