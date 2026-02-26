import { generateOpenApiDocument } from 'trpc-openapi';
import { OpenAPIV3 } from 'openapi-types';
import { appRouter } from './routers/appRouter.js';

// Generate OpenAPI schema document
export const openApiDocument: OpenAPIV3.Document = generateOpenApiDocument(
  appRouter,
  {
    title: 'Hyparvisor API',
    description:
      'OpenAPI compliant REST API for Hyparvisor built using tRPC with Express',
    version: '1.0.0',
    baseUrl: '/api/rest',
    docsUrl: 'https://github.com/C-H-F/hyparvisor',
    tags: ['user', 'file', 'vm', 'system', 'demo'],
  }
);
