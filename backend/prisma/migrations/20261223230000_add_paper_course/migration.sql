-- Student papers (APA, MLA) print the teacher, the course and the due date. Empty when not given.

-- AlterTable
ALTER TABLE "paper_details" ADD COLUMN "instructor" TEXT NOT NULL DEFAULT '',
ADD COLUMN "course" TEXT NOT NULL DEFAULT '',
ADD COLUMN "dueDate" TEXT NOT NULL DEFAULT '';
