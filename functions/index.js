const {
    onCall,
    HttpsError
} = require("firebase-functions/v2/https");

const {
    initializeApp
} = require("firebase-admin/app");

const {
    getAuth
} = require("firebase-admin/auth");

const {
    getFirestore,
    FieldValue
} = require("firebase-admin/firestore");

initializeApp();

const db = getFirestore();
const auth = getAuth();


// ============================================================
// HELPERS
// ============================================================

function normalizeEmail(email) {
    return String(email || "")
        .trim()
        .toLowerCase();
}


function normalizeRole(role) {
    return String(role || "MEMBER")
        .trim()
        .toUpperCase();
}


function isAdminRole(role) {

    const normalizedRole =
        normalizeRole(role);

    return (
        normalizedRole === "ADMIN" ||
        normalizedRole === "SUPER ADMIN" ||
        normalizedRole === "FOUNDER"
    );
}


function isDisabledStatus(status) {

    const normalizedStatus =
        String(status || "")
            .trim()
            .toLowerCase();

    return (
        normalizedStatus === "inactive" ||
        normalizedStatus === "suspended" ||
        normalizedStatus === "disabled" ||
        normalizedStatus === "rejected"
    );
}


function requireAuthenticated(request) {

    if (!request.auth) {

        throw new HttpsError(
            "unauthenticated",
            "You must be logged in."
        );

    }

    return request.auth;
}


function requireAdmin(request) {

    const authContext =
        requireAuthenticated(request);

    const isAdmin =
        authContext.token &&
        authContext.token.admin === true;

    if (!isAdmin) {

        throw new HttpsError(
            "permission-denied",
            "Administrator permission is required."
        );

    }

    return authContext;
}


function validatePassword(password) {

    const value =
        String(password || "");

    if (value.length < 8) {

        throw new HttpsError(
            "invalid-argument",
            "Password must contain at least 8 characters."
        );

    }

    return value;
}


function validateEmail(email) {

    const value =
        normalizeEmail(email);

    if (!value) {

        throw new HttpsError(
            "invalid-argument",
            "Email address is required."
        );

    }

    const emailPattern =
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!emailPattern.test(value)) {

        throw new HttpsError(
            "invalid-argument",
            "Please enter a valid email address."
        );

    }

    return value;
}


// ============================================================
// 1. FIRST ADMIN SETUP
//
// Used only for:
// nightfalldevils@gmail.com
//
// This allows the initial administrator to receive
// admin:true custom claim.
//
// Once an administrator already exists,
// normal users cannot use this function.
// ============================================================

exports.bootstrapAdmin = onCall(
    async (request) => {

        const authContext =
            requireAuthenticated(request);

        const email =
            normalizeEmail(
                authContext.token.email
            );

        const allowedEmail =
            "nightfalldevils@gmail.com";

        if (email !== allowedEmail) {

            throw new HttpsError(
                "permission-denied",
                "This account is not authorized for initial administrator setup."
            );

        }


        try {

            const currentUser =
                await auth.getUser(
                    authContext.uid
                );


            /*
             * If already admin, simply return success.
             */

            if (
                currentUser.customClaims &&
                currentUser.customClaims.admin === true
            ) {

                return {
                    success: true,
                    alreadyAdmin: true,
                    message:
                        "Administrator permission is already enabled."
                };

            }


            /*
             * Check whether an administrator
             * already exists in Firestore.
             */

            const adminSnapshot =
                await db
                    .collection("users")
                    .where(
                        "admin",
                        "==",
                        true
                    )
                    .limit(1)
                    .get();


            if (!adminSnapshot.empty) {

                throw new HttpsError(
                    "already-exists",
                    "An administrator account is already configured."
                );

            }


            /*
             * Set administrator claims.
             */

            await auth.setCustomUserClaims(
                authContext.uid,
                {
                    admin: true,
                    role: "ADMIN",
                    memberId: null
                }
            );


            /*
             * Create/update users document.
             */

            await db
                .collection("users")
                .doc(authContext.uid)
                .set(
                    {
                        uid:
                            authContext.uid,

                        email:
                            email,

                        role:
                            "ADMIN",

                        admin:
                            true,

                        active:
                            true,

                        setupCompleted:
                            true,

                        updatedAt:
                            FieldValue.serverTimestamp()
                    },
                    {
                        merge: true
                    }
                );


            return {
                success: true,
                alreadyAdmin: false,
                message:
                    "Administrator permission successfully granted."
            };


        } catch (error) {

            console.error(
                "bootstrapAdmin error:",
                error
            );


            if (
                error instanceof HttpsError
            ) {

                throw error;

            }


            throw new HttpsError(
                "internal",
                error.message ||
                "Unable to configure administrator account."
            );

        }

    }
);


// ============================================================
// 2. CREATE NEW MEMBER ACCOUNT
//
// ADMIN ONLY
//
// Creates:
// Firebase Authentication
// members/{memberId}
// users/{uid}
//
// Password is NEVER stored in Firestore.
// ============================================================

exports.createMemberAccount = onCall(
    async (request) => {

        requireAdmin(request);

        const data =
            request.data || {};


        const displayName =
            String(
                data.displayName || ""
            ).trim();


        const tiktokUsername =
            String(
                data.tiktokUsername || ""
            ).trim();


        const memberCode =
            String(
                data.memberCode || ""
            ).trim();


        const role =
            normalizeRole(
                data.role || "MEMBER"
            );


        const email =
            validateEmail(
                data.email
            );


        const password =
            validatePassword(
                data.password
            );


        const photoURL =
            String(
                data.photoURL || ""
            ).trim();


        const active =
            data.active !== false;


        if (!displayName) {

            throw new HttpsError(
                "invalid-argument",
                "Member name is required."
            );

        }


        if (!memberCode) {

            throw new HttpsError(
                "invalid-argument",
                "Member code is required."
            );

        }


        /*
         * Check duplicate member code.
         */

        const codeSnapshot =
            await db
                .collection("members")
                .where(
                    "memberCode",
                    "==",
                    memberCode
                )
                .limit(1)
                .get();


        if (!codeSnapshot.empty) {

            throw new HttpsError(
                "already-exists",
                "This member code already exists."
            );

        }


        /*
         * Check duplicate email in Authentication.
         */

        try {

            await auth.getUserByEmail(
                email
            );

            throw new HttpsError(
                "already-exists",
                "This email address is already registered."
            );

        } catch (error) {

            if (
                error instanceof HttpsError
            ) {

                throw error;

            }


            if (
                error.code !==
                "auth/user-not-found"
            ) {

                console.error(
                    "Email lookup error:",
                    error
                );

                throw new HttpsError(
                    "internal",
                    "Unable to check the email address."
                );

            }

        }


        let userRecord = null;
        let memberRef = null;

        try {

            /*
             * Create Firebase Authentication user.
             */

            userRecord =
                await auth.createUser(
                    {
                        email:
                            email,

                        password:
                            password,

                        emailVerified:
                            false,

                        disabled:
                            !active,

                        displayName:
                            displayName,

                        photoURL:
                            photoURL || undefined
                    }
                );


            const uid =
                userRecord.uid;


            /*
             * Create member document.
             */

            memberRef =
                db
                    .collection("members")
                    .doc();


            const memberData = {

                uid:
                    uid,

                displayName:
                    displayName,

                tiktokUsername:
                    tiktokUsername,

                memberCode:
                    memberCode,

                role:
                    role,

                email:
                    email,

                authEmail:
                    email,

                photoURL:
                    photoURL,

                active:
                    active,

                status:
                    active
                        ? "active"
                        : "disabled",

                authStatus:
                    active
                        ? "active"
                        : "disabled",

                createdAt:
                    FieldValue.serverTimestamp(),

                updatedAt:
                    FieldValue.serverTimestamp(),

                authCreatedAt:
                    FieldValue.serverTimestamp()

            };


            await memberRef.set(
                memberData
            );


            /*
             * Set custom claims.
             */

            await auth.setCustomUserClaims(
                uid,
                {
                    admin:
                        isAdminRole(role),

                    role:
                        role,

                    memberId:
                        memberRef.id
                }
            );


            /*
             * Create users/{uid}.
             */

            await db
                .collection("users")
                .doc(uid)
                .set(
                    {
                        uid:
                            uid,

                        memberId:
                            memberRef.id,

                        email:
                            email,

                        displayName:
                            displayName,

                        tiktokUsername:
                            tiktokUsername,

                        memberCode:
                            memberCode,

                        role:
                            role,

                        admin:
                            isAdminRole(role),

                        active:
                            active,

                        photoURL:
                            photoURL,

                        createdAt:
                            FieldValue.serverTimestamp(),

                        updatedAt:
                            FieldValue.serverTimestamp()
                    }
                );


            return {

                success:
                    true,

                uid:
                    uid,

                memberId:
                    memberRef.id,

                email:
                    email,

                role:
                    role,

                message:
                    "Member account created successfully."

            };


        } catch (error) {

            console.error(
                "createMemberAccount error:",
                error
            );


            /*
             * Rollback Firestore member record
             * if something fails after creation.
             */

            if (memberRef) {

                try {

                    await memberRef.delete();

                } catch (rollbackError) {

                    console.error(
                        "Member rollback failed:",
                        rollbackError
                    );

                }

            }


            /*
             * Rollback Authentication user.
             */

            if (userRecord) {

                try {

                    await auth.deleteUser(
                        userRecord.uid
                    );

                } catch (rollbackError) {

                    console.error(
                        "Auth rollback failed:",
                        rollbackError
                    );

                }

            }


            if (
                error instanceof HttpsError
            ) {

                throw error;

            }


            throw new HttpsError(
                "internal",
                error.message ||
                "Unable to create member account."
            );

        }

    }
);


// ============================================================
// 3. RESTORE / LINK OLD MEMBER ACCOUNT
//
// ADMIN ONLY
//
// IMPORTANT:
// Does NOT create a new member document.
//
// It updates the EXISTING old member record.
// ============================================================

exports.restoreMemberAccount = onCall(
    async (request) => {

        requireAdmin(request);

        const data =
            request.data || {};


        const memberId =
            String(
                data.memberId || ""
            ).trim();


        const email =
            validateEmail(
                data.email
            );


        const password =
            validatePassword(
                data.password
            );


        if (!memberId) {

            throw new HttpsError(
                "invalid-argument",
                "Member ID is required."
            );

        }


        const memberRef =
            db
                .collection("members")
                .doc(memberId);


        const memberSnapshot =
            await memberRef.get();


        if (!memberSnapshot.exists) {

            throw new HttpsError(
                "not-found",
                "The old member record was not found."
            );

        }


        const member =
            memberSnapshot.data();


        /*
         * Already linked.
         */

        if (member.uid) {

            throw new HttpsError(
                "already-exists",
                "This member record is already connected to a Firebase account."
            );

        }


        let userRecord = null;
        let createdNewAuthUser = false;


        try {

            /*
             * Check whether email already exists.
             */

            try {

                userRecord =
                    await auth.getUserByEmail(
                        email
                    );

            } catch (error) {

                if (
                    error.code ===
                    "auth/user-not-found"
                ) {

                    userRecord =
                        await auth.createUser(
                            {
                                email:
                                    email,

                                password:
                                    password,

                                emailVerified:
                                    false,

                                disabled:
                                    isDisabledStatus(
                                        member.status
                                    ),

                                displayName:
                                    member.displayName ||
                                    member.tiktokUsername ||
                                    "NIGHTFALL DEVILS Member",

                                photoURL:
                                    member.photoURL ||
                                    undefined
                            }
                        );

                    createdNewAuthUser =
                        true;

                } else {

                    throw error;

                }

            }


            const uid =
                userRecord.uid;


            /*
             * Existing Auth user may belong to
             * another member.
             */

            const linkedMemberSnapshot =
                await db
                    .collection("members")
                    .where(
                        "uid",
                        "==",
                        uid
                    )
                    .limit(1)
                    .get();


            if (
                !linkedMemberSnapshot.empty
            ) {

                const existingDoc =
                    linkedMemberSnapshot
                        .docs[0];


                if (
                    existingDoc.id !==
                    memberId
                ) {

                    throw new HttpsError(
                        "already-exists",
                        "This Firebase account is already linked to another member."
                    );

                }

            }


            const role =
                normalizeRole(
                    member.role ||
                    "MEMBER"
                );


            const disabled =
                isDisabledStatus(
                    member.status
                ) ||
                member.active === false;


            /*
             * Update Authentication user.
             */

            await auth.updateUser(
                uid,
                {
                    email:
                        email,

                    password:
                        password,

                    disabled:
                        disabled,

                    displayName:
                        member.displayName ||
                        member.tiktokUsername ||
                        "NIGHTFALL DEVILS Member",

                    photoURL:
                        member.photoURL ||
                        undefined
                }
            );


            /*
             * Set claims.
             */

            await auth.setCustomUserClaims(
                uid,
                {
                    admin:
                        isAdminRole(role),

                    role:
                        role,

                    memberId:
                        memberId
                }
            );


            /*
             * IMPORTANT:
             * Update the SAME old member record.
             */

            await memberRef.update(
                {
                    uid:
                        uid,

                    email:
                        email,

                    authEmail:
                        email,

                    authStatus:
                        disabled
                            ? "disabled"
                            : "active",

                    active:
                        !disabled,

                    status:
                        disabled
                            ? "disabled"
                            : "active",

                    authLinkedAt:
                        FieldValue.serverTimestamp(),

                    updatedAt:
                        FieldValue.serverTimestamp()
                }
            );


            /*
             * Create/update users/{uid}.
             */

            await db
                .collection("users")
                .doc(uid)
                .set(
                    {
                        uid:
                            uid,

                        memberId:
                            memberId,

                        email:
                            email,

                        displayName:
                            member.displayName ||
                            "",

                        tiktokUsername:
                            member.tiktokUsername ||
                            "",

                        memberCode:
                            member.memberCode ||
                            "",

                        role:
                            role,

                        admin:
                            isAdminRole(role),

                        active:
                            !disabled,

                        photoURL:
                            member.photoURL ||
                            "",

                        restored:
                            true,

                        restoredAt:
                            FieldValue.serverTimestamp(),

                        updatedAt:
                            FieldValue.serverTimestamp()
                    },
                    {
                        merge: true
                    }
                );


            return {

                success:
                    true,

                memberId:
                    memberId,

                uid:
                    uid,

                email:
                    email,

                message:
                    "Previous member record successfully restored and connected."

            };


        } catch (error) {

            console.error(
                "restoreMemberAccount error:",
                error
            );


            /*
             * Only delete Auth account if THIS function
             * created it and the operation failed.
             */

            if (
                createdNewAuthUser &&
                userRecord
            ) {

                try {

                    await auth.deleteUser(
                        userRecord.uid
                    );

                } catch (rollbackError) {

                    console.error(
                        "Restore Auth rollback failed:",
                        rollbackError
                    );

                }

            }


            if (
                error instanceof HttpsError
            ) {

                throw error;

            }


            throw new HttpsError(
                "internal",
                error.message ||
                "Unable to restore member account."
            );

        }

    }
);


// Keep compatibility with the previous recovery system.
//
// Old recovery page may call:
// linkOldMemberAccount
//
// It now uses the permanent restore system.

exports.linkOldMemberAccount =
    exports.restoreMemberAccount;


// ============================================================
// 4. UPDATE MEMBER ACCOUNT
//
// ADMIN ONLY
//
// Updates both:
// Firebase Auth
// members/{memberId}
// users/{uid}
// ============================================================

exports.updateMemberAccount = onCall(
    async (request) => {

        requireAdmin(request);

        const data =
            request.data || {};


        const memberId =
            String(
                data.memberId || ""
            ).trim();


        if (!memberId) {

            throw new HttpsError(
                "invalid-argument",
                "Member ID is required."
            );

        }


        const memberRef =
            db
                .collection("members")
                .doc(memberId);


        const memberSnapshot =
            await memberRef.get();


        if (!memberSnapshot.exists) {

            throw new HttpsError(
                "not-found",
                "Member record not found."
            );

        }


        const currentMember =
            memberSnapshot.data();


        if (!currentMember.uid) {

            throw new HttpsError(
                "failed-precondition",
                "This member has no Firebase account. Restore the member account first."
            );

        }


        const uid =
            currentMember.uid;


        const displayName =
            data.displayName !== undefined
                ? String(
                    data.displayName || ""
                ).trim()
                : currentMember.displayName || "";


        const tiktokUsername =
            data.tiktokUsername !== undefined
                ? String(
                    data.tiktokUsername || ""
                ).trim()
                : currentMember.tiktokUsername || "";


        const memberCode =
            data.memberCode !== undefined
                ? String(
                    data.memberCode || ""
                ).trim()
                : currentMember.memberCode || "";


        const role =
            data.role !== undefined
                ? normalizeRole(
                    data.role
                )
                : normalizeRole(
                    currentMember.role
                );


        const email =
            data.email !== undefined
                ? validateEmail(
                    data.email
                )
                : normalizeEmail(
                    currentMember.email
                );


        const photoURL =
            data.photoURL !== undefined
                ? String(
                    data.photoURL || ""
                ).trim()
                : currentMember.photoURL || "";


        const active =
            data.active !== undefined
                ? Boolean(data.active)
                : currentMember.active !== false;


        /*
         * Check email change.
         */

        if (
            email !==
            normalizeEmail(
                currentMember.email
            )
        ) {

            try {

                const existingUser =
                    await auth.getUserByEmail(
                        email
                    );


                if (
                    existingUser.uid !== uid
                ) {

                    throw new HttpsError(
                        "already-exists",
                        "This email address is already used by another account."
                    );

                }

            } catch (error) {

                if (
                    error instanceof HttpsError
                ) {

                    throw error;

                }


                if (
                    error.code !==
                    "auth/user-not-found"
                ) {

                    throw new HttpsError(
                        "internal",
                        "Unable to verify the new email address."
                    );

                }

            }

        }


        const disabled =
            !active;


        try {

            /*
             * Update Firebase Authentication.
             */

            await auth.updateUser(
                uid,
                {
                    email:
                        email,

                    displayName:
                        displayName,

                    photoURL:
                        photoURL || undefined,

                    disabled:
                        disabled
                }
            );


            /*
             * Update custom claims.
             */

            await auth.setCustomUserClaims(
                uid,
                {
                    admin:
                        isAdminRole(role),

                    role:
                        role,

                    memberId:
                        memberId
                }
            );


            /*
             * Update member record.
             */

            await memberRef.update(
                {
                    displayName:
                        displayName,

                    tiktokUsername:
                        tiktokUsername,

                    memberCode:
                        memberCode,

                    role:
                        role,

                    email:
                        email,

                    authEmail:
                        email,

                    photoURL:
                        photoURL,

                    active:
                        active,

                    status:
                        active
                            ? "active"
                            : "disabled",

                    authStatus:
                        active
                            ? "active"
                            : "disabled",

                    updatedAt:
                        FieldValue.serverTimestamp()
                }
            );


            /*
             * Update users record.
             */

            await db
                .collection("users")
                .doc(uid)
                .set(
                    {
                        uid:
                            uid,

                        memberId:
                            memberId,

                        displayName:
                            displayName,

                        tiktokUsername:
                            tiktokUsername,

                        memberCode:
                            memberCode,

                        role:
                            role,

                        admin:
                            isAdminRole(role),

                        email:
                            email,

                        photoURL:
                            photoURL,

                        active:
                            active,

                        updatedAt:
                            FieldValue.serverTimestamp()
                    },
                    {
                        merge: true
                    }
                );


            return {

                success:
                    true,

                memberId:
                    memberId,

                uid:
                    uid,

                message:
                    "Member account updated successfully."

            };


        } catch (error) {

            console.error(
                "updateMemberAccount error:",
                error
            );


            if (
                error instanceof HttpsError
            ) {

                throw error;

            }


            throw new HttpsError(
                "internal",
                error.message ||
                "Unable to update member account."
            );

        }

    }
);


// ============================================================
// 5. CHANGE MEMBER PASSWORD
//
// ADMIN ONLY
// ============================================================

exports.changeMemberPassword = onCall(
    async (request) => {

        requireAdmin(request);

        const data =
            request.data || {};


        const memberId =
            String(
                data.memberId || ""
            ).trim();


        const password =
            validatePassword(
                data.password
            );


        if (!memberId) {

            throw new HttpsError(
                "invalid-argument",
                "Member ID is required."
            );

        }


        const memberSnapshot =
            await db
                .collection("members")
                .doc(memberId)
                .get();


        if (!memberSnapshot.exists) {

            throw new HttpsError(
                "not-found",
                "Member record not found."
            );

        }


        const member =
            memberSnapshot.data();


        if (!member.uid) {

            throw new HttpsError(
                "failed-precondition",
                "This member has no Firebase Authentication account."
            );

        }


        try {

            await auth.updateUser(
                member.uid,
                {
                    password:
                        password
                }
            );


            await db
                .collection("members")
                .doc(memberId)
                .update(
                    {
                        passwordChangedAt:
                            FieldValue.serverTimestamp(),

                        updatedAt:
                            FieldValue.serverTimestamp()
                    }
                );


            await db
                .collection("users")
                .doc(member.uid)
                .set(
                    {
                        passwordChangedAt:
                            FieldValue.serverTimestamp(),

                        updatedAt:
                            FieldValue.serverTimestamp()
                    },
                    {
                        merge: true
                    }
                );


            return {

                success:
                    true,

                memberId:
                    memberId,

                message:
                    "Member password changed successfully."

            };


        } catch (error) {

            console.error(
                "changeMemberPassword error:",
                error
            );


            throw new HttpsError(
                "internal",
                error.message ||
                "Unable to change member password."
            );

        }

    }
);


// ============================================================
// 6. ENABLE / DISABLE MEMBER ACCOUNT
//
// ADMIN ONLY
// ============================================================

exports.setMemberStatus = onCall(
    async (request) => {

        requireAdmin(request);

        const data =
            request.data || {};


        const memberId =
            String(
                data.memberId || ""
            ).trim();


        const active =
            Boolean(
                data.active
            );


        if (!memberId) {

            throw new HttpsError(
                "invalid-argument",
                "Member ID is required."
            );

        }


        const memberRef =
            db
                .collection("members")
                .doc(memberId);


        const memberSnapshot =
            await memberRef.get();


        if (!memberSnapshot.exists) {

            throw new HttpsError(
                "not-found",
                "Member record not found."
            );

        }


        const member =
            memberSnapshot.data();


        if (!member.uid) {

            throw new HttpsError(
                "failed-precondition",
                "This member has no Firebase Authentication account."
            );

        }


        try {

            await auth.updateUser(
                member.uid,
                {
                    disabled:
                        !active
                }
            );


            await memberRef.update(
                {
                    active:
                        active,

                    status:
                        active
                            ? "active"
                            : "disabled",

                    authStatus:
                        active
                            ? "active"
                            : "disabled",

                    updatedAt:
                        FieldValue.serverTimestamp()
                }
            );


            await db
                .collection("users")
                .doc(member.uid)
                .set(
                    {
                        active:
                            active,

                        updatedAt:
                            FieldValue.serverTimestamp()
                    },
                    {
                        merge: true
                    }
                );


            return {

                success:
                    true,

                memberId:
                    memberId,

                active:
                    active,

                message:
                    active
                        ? "Member account enabled."
                        : "Member account disabled."

            };


        } catch (error) {

            console.error(
                "setMemberStatus error:",
                error
            );


            throw new HttpsError(
                "internal",
                error.message ||
                "Unable to update member account status."
            );

        }

    }
);


// ============================================================
// 7. SCAN OLD MEMBER RECORDS
//
// ADMIN ONLY
//
// Does NOT modify anything.
//
// Used by Admin Panel to determine:
// - total members
// - connected members
// - old records needing restoration
// ============================================================

exports.scanMemberRecords = onCall(
    async (request) => {

        requireAdmin(request);


        try {

            const snapshot =
                await db
                    .collection("members")
                    .get();


            let total =
                0;

            let connected =
                0;

            let needsRestore =
                0;


            const members = [];


            snapshot.forEach(
                (doc) => {

                    const data =
                        doc.data();


                    total++;


                    if (data.uid) {

                        connected++;

                    } else {

                        needsRestore++;

                    }


                    members.push(
                        {
                            id:
                                doc.id,

                            displayName:
                                data.displayName ||
                                "",

                            tiktokUsername:
                                data.tiktokUsername ||
                                "",

                            memberCode:
                                data.memberCode ||
                                "",

                            role:
                                data.role ||
                                "MEMBER",

                            email:
                                data.email ||
                                "",

                            uid:
                                data.uid ||
                                null,

                            active:
                                data.active !== false,

                            status:
                                data.status ||
                                "",

                            authStatus:
                                data.authStatus ||
                                "",

                            needsRestore:
                                !data.uid
                        }
                    );

                }
            );


            return {

                success:
                    true,

                total:
                    total,

                connected:
                    connected,

                needsRestore:
                    needsRestore,

                members:
                    members

            };


        } catch (error) {

            console.error(
                "scanMemberRecords error:",
                error
            );


            throw new HttpsError(
                "internal",
                error.message ||
                "Unable to scan member records."
            );

        }

    }
);


// ============================================================
// 8. HEALTH CHECK
//
// ADMIN ONLY
//
// Used by Settings → System Status
// ============================================================

exports.adminSystemHealth = onCall(
    async (request) => {

        requireAdmin(request);


        try {

            const memberSnapshot =
                await db
                    .collection("members")
                    .limit(1)
                    .get();


            return {

                success:
                    true,

                firebase:
                    "connected",

                firestore:
                    memberSnapshot
                        ? "connected"
                        : "unknown",

                authentication:
                    "connected",

                timestamp:
                    new Date().toISOString()

            };


        } catch (error) {

            console.error(
                "adminSystemHealth error:",
                error
            );


            throw new HttpsError(
                "internal",
                error.message ||
                "Firebase system health check failed."
            );

        }

    }
);
