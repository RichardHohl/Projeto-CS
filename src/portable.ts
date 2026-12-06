/**
 * Portable single-process entry: API + worker in one Node process.
 * Used by the Windows portable package (start.bat -> node server.js).
 * Importing the two entry modules starts both (they self-execute).
 */
import './server/index.js'
import './worker/index.js'
