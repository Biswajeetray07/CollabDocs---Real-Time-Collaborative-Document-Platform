-- CreateTable
CREATE TABLE "workspace_chats" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workspace_chats_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workspace_chat_messages" (
    "id" TEXT NOT NULL,
    "chatId" TEXT NOT NULL,
    "senderId" TEXT,
    "content" TEXT NOT NULL,
    "documentId" TEXT,
    "replyToMessageId" TEXT,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workspace_chat_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workspace_chat_read_states" (
    "id" TEXT NOT NULL,
    "chatId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "lastReadMessageId" TEXT,
    "lastReadAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workspace_chat_read_states_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "workspace_chats_workspaceId_key" ON "workspace_chats"("workspaceId");

-- CreateIndex
CREATE INDEX "workspace_chat_messages_chatId_createdAt_id_idx" ON "workspace_chat_messages"("chatId", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "workspace_chat_messages_senderId_idx" ON "workspace_chat_messages"("senderId");

-- CreateIndex
CREATE INDEX "workspace_chat_read_states_userId_idx" ON "workspace_chat_read_states"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "workspace_chat_read_states_chatId_userId_key" ON "workspace_chat_read_states"("chatId", "userId");

-- AddForeignKey
ALTER TABLE "workspace_chats" ADD CONSTRAINT "workspace_chats_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspace_chat_messages" ADD CONSTRAINT "workspace_chat_messages_chatId_fkey" FOREIGN KEY ("chatId") REFERENCES "workspace_chats"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspace_chat_messages" ADD CONSTRAINT "workspace_chat_messages_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspace_chat_messages" ADD CONSTRAINT "workspace_chat_messages_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspace_chat_messages" ADD CONSTRAINT "workspace_chat_messages_replyToMessageId_fkey" FOREIGN KEY ("replyToMessageId") REFERENCES "workspace_chat_messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspace_chat_read_states" ADD CONSTRAINT "workspace_chat_read_states_chatId_fkey" FOREIGN KEY ("chatId") REFERENCES "workspace_chats"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspace_chat_read_states" ADD CONSTRAINT "workspace_chat_read_states_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspace_chat_read_states" ADD CONSTRAINT "workspace_chat_read_states_lastReadMessageId_fkey" FOREIGN KEY ("lastReadMessageId") REFERENCES "workspace_chat_messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;
