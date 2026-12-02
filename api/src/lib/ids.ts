/** Record ids are random UUIDs made by the Worker, so a batch can refer to rows it is creating. */
export const newId = (): string => crypto.randomUUID();
