const {
    onDocumentCreated,
    onDocumentUpdated
} = require("firebase-functions/v2/firestore");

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


/* =========================================================
   HELPER FUNCTIONS
========================================================= */

function getRoleInfo(role) {
    const cleanRole = String(role || "Member").trim();
    const normalizedRole = cleanRole.toLowerCase();

    const isAdmin =
        normalizedRole === "admin" ||
        normalizedRole === "super admin" ||
        normalizedRole === "founder";

    return {
        role: cleanRole,
        isAdmin
    };
}


function isDisabledStatus(status) {
    const normalizedStatus =
        String(status || "").trim().toLowerCase();

    return (
        normalizedStatus === "rejected" ||
        normalizedStatus === "inactive" ||
        normalizedStatus === "suspended" ||
        normalizedStatus === "disabled"
    );
}


/* =========================================================
   #6A-1
   CREATE MEMBER ACCOUNT
========================================================= */

exports.createMemberAccount = onCall(
    async (request) => {

        /* -------------------------------------------------
           CHECK LOGIN
        ------------------------------------------------- */

        if (!request.auth) {
            throw new HttpsError(
                "unauthenticated",
                "You must be logged in."
            );
        }


        /* -------------------------------------------------
           CHECK ADMIN CLAIM
        ------------------------------------------------- */

        if (request.auth.token.admin !== true) {
            throw new HttpsError(
                "permission-denied",
                "Only an administrator can create member accounts."
            );
        }


        /* -------------------------------------------------
           GET DATA
        ------------------------------------------------- */

        const data = request.data || {};

        const displayName =
            String(data.displayName || "").trim();

        const tiktokUsername =
            String(data.tiktokUsername || "").trim();

        const memberCode =
            String(data.memberCode || "").trim();

        const role =
            String(data.role || "Member").trim();

        const email =
            String(data.email || "")
                .trim()
                .toLowerCase();

        const password =
            String(data.password || "");

        const photoURL =
            String(data.photoURL || "").trim();

        const active =
            data.active !== false;


        /* -------------------------------------------------
           VALIDATION
        ------------------------------------------------- */

        if (!displayName) {
            throw new HttpsError(
                "invalid-argument",
                "Display name is required."
            );
        }

        if (!email) {
            throw new HttpsError(
                "invalid-argument",
                "Email address is required."
            );
        }

        if (!password) {
            throw new HttpsError(
                "invalid-argument",
                "Password is required."
            );
        }

        if (password.length < 6) {
            throw new HttpsError(
                "invalid-argument",
                "Password must be at least 6 characters."
            );
        }


        /* -------------------------------------------------
           ROLE
        ------------------------------------------------- */

        const roleInfo = getRoleInfo(role);


        /* -------------------------------------------------
           CREATE FIREBASE AUTH USER
        ------------------------------------------------- */

        let userRecord;

        try {

            userRecord = await auth.createUser({
                email: email,
                password: password,
                emailVerified: false,
                disabled: !active,
                displayName: displayName,
                photoURL: photoURL || undefined
            });

        } catch (error) {

            console.error(
                "Firebase Auth creation error:",
                error
            );

            if (error.code === "auth/email-already-exists") {
                throw new HttpsError(
                    "already-exists",
                    "This email address is already registered in Firebase Authentication."
                );
            }

            if (error.code === "auth/invalid-email") {
                throw new HttpsError(
                    "invalid-argument",
                    "The email address is invalid."
                );
            }

            if (error.code === "auth/password-does-not-meet-requirements") {
                throw new HttpsError(
                    "invalid-argument",
                    "The password does not meet Firebase password requirements."
                );
            }

            throw new HttpsError(
                "internal",
                error.message ||
                "Failed to create Firebase Authentication account."
            );
        }


        /* -------------------------------------------------
           SET CUSTOM CLAIMS
        ------------------------------------------------- */

        try {

            await auth.setCustomUserClaims(
                userRecord.uid,
                {
                    role: roleInfo.role,
                    admin: roleInfo.isAdmin,
                    memberId: userRecord.uid
                }
            );

        } catch (error) {

            console.error(
                "Custom claims error:",
                error
            );

            /* Roll back Auth account if claims fail */

            try {
                await auth.deleteUser(userRecord.uid);
            } catch (deleteError) {
                console.error(
                    "Rollback delete error:",
                    deleteError
                );
            }

            throw new HttpsError(
                "internal",
                "Failed to configure member permissions."
            );
        }


        /* -------------------------------------------------
           CREATE MEMBERS DOCUMENT
        ------------------------------------------------- */

        let memberRef;

        try {

            memberRef = db.collection("members").doc();

            await memberRef.set({
                uid: userRecord.uid,

                displayName: displayName,

                tiktokUsername: tiktokUsername,

                memberCode: memberCode,

                role: roleInfo.role,

                active: active,

                status: active
                    ? "active"
                    : "inactive",

                email: email,

                authEmail: email,

                authStatus: active
                    ? "active"
                    : "disabled",

                photoURL: photoURL,

                createdAt:
                    FieldValue.serverTimestamp(),

                updatedAt:
                    FieldValue.serverTimestamp(),

                authCreatedAt:
                    FieldValue.serverTimestamp(),

                createdBy:
                    request.auth.uid
            });


        } catch (error) {

            console.error(
                "Member document creation error:",
                error
            );


            /* -------------------------------------------------
               ROLLBACK AUTH USER
            ------------------------------------------------- */

            try {

                await auth.deleteUser(
                    userRecord.uid
                );

            } catch (deleteError) {

                console.error(
                    "Auth rollback error:",
                    deleteError
                );

            }


            throw new HttpsError(
                "internal",
                "Failed to create the member record."
            );
        }


        /* -------------------------------------------------
           CREATE USERS DOCUMENT
        ------------------------------------------------- */

        try {

            await db
                .collection("users")
                .doc(userRecord.uid)
                .set({

                    uid: userRecord.uid,

                    email: email,

                    displayName: displayName,

                    tiktokUsername: tiktokUsername,

                    memberCode: memberCode,

                    role: roleInfo.role,

                    admin: roleInfo.isAdmin,

                    status: active
                        ? "active"
                        : "inactive",

                    active: active,

                    memberId: memberRef.id,

                    photoURL: photoURL,

                    createdAt:
                        FieldValue.serverTimestamp(),

                    updatedAt:
                        FieldValue.serverTimestamp(),

                    createdBy:
                        request.auth.uid
                });

        } catch (error) {

            console.error(
                "Users document creation error:",
                error
            );


            /* -------------------------------------------------
               ROLLBACK BOTH DOCUMENT AND AUTH
            ------------------------------------------------- */

            try {
                await memberRef.delete();
            } catch (deleteMemberError) {
                console.error(
                    "Member rollback error:",
                    deleteMemberError
                );
            }

            try {
                await auth.deleteUser(
                    userRecord.uid
                );
            } catch (deleteAuthError) {
                console.error(
                    "Auth rollback error:",
                    deleteAuthError
                );
            }

            throw new HttpsError(
                "internal",
                "Failed to create the user profile."
            );
        }


        /* -------------------------------------------------
           SUCCESS
        ------------------------------------------------- */

        console.log(
            `Member account created successfully: ${email}`
        );


        return {

            success: true,

            message:
                "Member account created successfully.",

            uid:
                userRecord.uid,

            memberId:
                memberRef.id,

            email:
                email,

            role:
                roleInfo.role
        };
    }
);


/* =========================================================
   EXISTING TRIGGER
   CREATE AUTH ACCOUNT WHEN A MEMBER DOCUMENT IS CREATED
========================================================= */

exports.createMemberAuthAccount =
    onDocumentCreated(
        "members/{memberId}",
        async event => {

            const snapshot = event.data;

            if (!snapshot) return;

            const member =
                snapshot.data();

            const memberId =
                event.params.memberId;


            /* -------------------------------------------------
               IF ACCOUNT ALREADY CREATED BY createMemberAccount
               DO NOTHING
            ------------------------------------------------- */

            if (member.uid) {

                console.log(
                    `Member ${memberId} already has UID.`
                );

                return;
            }


            const email =
                String(member.email || "")
                    .trim()
                    .toLowerCase();


            if (!email) {

                console.log(
                    `Member ${memberId} has no email.`
                );

                await snapshot.ref.update({

                    authStatus:
                        "email_required",

                    authError:
                        "Member email is required before creating the Firebase Authentication account.",

                    updatedAt:
                        FieldValue.serverTimestamp()
                });

                return;
            }


            try {

                let userRecord;


                /* -------------------------------------------------
                   FIND EXISTING AUTH USER
                ------------------------------------------------- */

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

                        /*
                         * IMPORTANT:
                         *
                         * This legacy trigger does NOT create
                         * a password.
                         *
                         * New accounts should use
                         * createMemberAccount().
                         */

                        userRecord =
                            await auth.createUser({

                                email:
                                    email,

                                emailVerified:
                                    false,

                                disabled:
                                    false,

                                displayName:
                                    member.displayName ||
                                    member.tiktokUsername ||
                                    "NIGHTFALL DEVILS Member"
                            });

                    } else {

                        throw error;
                    }
                }


                const role =
                    String(
                        member.role ||
                        "Member"
                    ).trim();


                const roleInfo =
                    getRoleInfo(role);


                await auth.setCustomUserClaims(
                    userRecord.uid,
                    {

                        role:
                            roleInfo.role,

                        admin:
                            roleInfo.isAdmin,

                        memberId:
                            memberId
                    }
                );


                await snapshot.ref.update({

                    uid:
                        userRecord.uid,

                    authStatus:
                        "created",

                    authCreatedAt:
                        FieldValue.serverTimestamp(),

                    authEmail:
                        email,

                    updatedAt:
                        FieldValue.serverTimestamp()
                });


                console.log(
                    `Firebase Auth account created/linked for ${email}`
                );


            } catch (error) {

                console.error(
                    `Failed to create Auth account for ${memberId}:`,
                    error
                );


                await snapshot.ref.update({

                    authStatus:
                        "error",

                    authError:
                        error.message ||
                        "Unknown Firebase Authentication error.",

                    updatedAt:
                        FieldValue.serverTimestamp()
                });
            }
        }
    );


/* =========================================================
   UPDATE MEMBER AUTH ACCOUNT
========================================================= */

exports.updateMemberAuthAccount =
    onDocumentUpdated(
        "members/{memberId}",
        async event => {

            const before =
                event.data.before.data();

            const after =
                event.data.after.data();

            const memberId =
                event.params.memberId;


            if (!after.uid) return;


            const roleChanged =
                before.role !== after.role;

            const statusChanged =
                before.status !== after.status;

            const activeChanged =
                before.active !== after.active;

            const emailChanged =
                before.email !== after.email;

            const nameChanged =
                before.displayName !==
                after.displayName;

            const photoChanged =
                before.photoURL !==
                after.photoURL;


            if (
                !roleChanged &&
                !statusChanged &&
                !activeChanged &&
                !emailChanged &&
                !nameChanged &&
                !photoChanged
            ) {

                return;
            }


            try {

                const userRecord =
                    await auth.getUser(
                        after.uid
                    );


                const roleInfo =
                    getRoleInfo(
                        after.role
                    );


                const shouldDisable =
                    isDisabledStatus(
                        after.status
                    ) ||
                    after.active === false;


                const updateData = {

                    displayName:
                        after.displayName ||
                        after.tiktokUsername ||
                        userRecord.displayName ||
                        "NIGHTFALL DEVILS Member",

                    disabled:
                        shouldDisable
                };


                if (
                    after.photoURL !==
                    undefined
                ) {

                    updateData.photoURL =
                        after.photoURL || null;
                }


                if (
                    after.email &&
                    String(after.email)
                        .trim()
                        .toLowerCase() !==
                    String(userRecord.email || "")
                        .trim()
                        .toLowerCase()
                ) {

                    updateData.email =
                        String(after.email)
                            .trim()
                            .toLowerCase();
                }


                await auth.updateUser(
                    after.uid,
                    updateData
                );


                await auth.setCustomUserClaims(
                    after.uid,
                    {

                        role:
                            roleInfo.role,

                        admin:
                            roleInfo.isAdmin,

                        memberId:
                            memberId
                    }
                );


                await event.data.after.ref.update({

                    authStatus:
                        shouldDisable
                            ? "disabled"
                            : "active",

                    updatedAt:
                        FieldValue.serverTimestamp()
                });


                /*
                 * Keep users/{uid} synchronized.
                 */

                await db
                    .collection("users")
                    .doc(after.uid)
                    .set({

                        uid:
                            after.uid,

                        email:
                            after.email ||
                            userRecord.email ||
                            "",

                        displayName:
                            after.displayName ||
                            after.tiktokUsername ||
                            "",

                        tiktokUsername:
                            after.tiktokUsername ||
                            "",

                        memberCode:
                            after.memberCode ||
                            "",

                        role:
                            roleInfo.role,

                        admin:
                            roleInfo.isAdmin,

                        active:
                            after.active !== false,

                        status:
                            shouldDisable
                                ? "inactive"
                                : "active",

                        memberId:
                            memberId,

                        photoURL:
                            after.photoURL ||
                            "",

                        updatedAt:
                            FieldValue.serverTimestamp()

                    }, {
                        merge: true
                    });


                console.log(
                    `Auth account updated for member ${memberId}`
                );


            } catch (error) {

                console.error(
                    `Failed updating Auth account for ${memberId}:`,
                    error
                );


                await event.data.after.ref.update({

                    authStatus:
                        "error",

                    authError:
                        error.message ||
                        "Unknown Firebase Authentication error.",

                    updatedAt:
                        FieldValue.serverTimestamp()
                });
            }
        }
    );
exports.linkOldMemberAccount = onCall(
    async (request) => {

        // ==============================
        // ADMIN ONLY
        // ==============================

        if (!request.auth) {
            throw new HttpsError(
                "unauthenticated",
                "You must be logged in."
            );
        }

        const callerToken = request.auth.token || {};

        if (callerToken.admin !== true) {
            throw new HttpsError(
                "permission-denied",
                "Only administrators can link old member accounts."
            );
        }

        // ==============================
        // INPUT
        // ==============================

        const memberId = String(
            request.data?.memberId || ""
        ).trim();

        const email = String(
            request.data?.email || ""
        ).trim().toLowerCase();

        const password = String(
            request.data?.password || ""
        );

        if (!memberId) {
            throw new HttpsError(
                "invalid-argument",
                "Member ID is required."
            );
        }

        if (!email) {
            throw new HttpsError(
                "invalid-argument",
                "Email is required."
            );
        }

        if (password.length < 6) {
            throw new HttpsError(
                "invalid-argument",
                "Password must contain at least 6 characters."
            );
        }

        // ==============================
        // GET EXISTING MEMBER
        // ==============================

        const memberRef = db
            .collection("members")
            .doc(memberId);

        const memberSnap = await memberRef.get();

        if (!memberSnap.exists) {
            throw new HttpsError(
                "not-found",
                "Old member record was not found."
            );
        }

        const member = memberSnap.data();

        // ==============================
        // PREVENT DUPLICATE LINK
        // ==============================

        if (member.uid) {
            throw new HttpsError(
                "already-exists",
                "This member is already linked to a Firebase Authentication account."
            );
        }

        // ==============================
        // CHECK EMAIL
        // ==============================

        let userRecord;

        try {

            try {

                // Check whether email already exists
                userRecord = await auth.getUserByEmail(email);

            } catch (error) {

                if (error.code === "auth/user-not-found") {

                    // Create new Firebase Auth account
                    userRecord = await auth.createUser({
                        email: email,
                        password: password,
                        emailVerified: false,
                        disabled: false,
                        displayName:
                            member.displayName ||
                            member.tiktokUsername ||
                            "NIGHTFALL DEVILS Member"
                    });

                } else {

                    throw error;

                }
            }

            // ==============================
            // ROLE
            // ==============================

            const role = String(
                member.role || "Member"
            ).trim();

            const normalizedRole =
                role.toLowerCase();

            const isAdmin =
                normalizedRole === "admin" ||
                normalizedRole === "super admin" ||
                normalizedRole === "founder";

            // ==============================
            // STATUS
            // ==============================

            const normalizedStatus =
                String(
                    member.status ||
                    (member.active === false
                        ? "inactive"
                        : "active")
                ).toLowerCase();

            const shouldDisable =
                normalizedStatus === "inactive" ||
                normalizedStatus === "suspended" ||
                normalizedStatus === "disabled" ||
                normalizedStatus === "rejected";

            // ==============================
            // CUSTOM CLAIMS
            // ==============================

            await auth.setCustomUserClaims(
                userRecord.uid,
                {
                    role: role,
                    admin: isAdmin,
                    memberId: memberId
                }
            );

            // ==============================
            // UPDATE EXISTING MEMBER
            // ==============================

            await memberRef.update({

                uid: userRecord.uid,

                email: email,

                authEmail: email,

                authStatus:
                    shouldDisable
                        ? "disabled"
                        : "linked",

                status:
                    member.status ||
                    (member.active === false
                        ? "inactive"
                        : "active"),

                active:
                    member.active !== false,

                authLinkedAt:
                    FieldValue.serverTimestamp(),

                updatedAt:
                    FieldValue.serverTimestamp()

            });

            // ==============================
            // USERS DOCUMENT
            // ==============================

            await db
                .collection("users")
                .doc(userRecord.uid)
                .set(
                    {
                        uid: userRecord.uid,

                        memberId: memberId,

                        displayName:
                            member.displayName ||
                            member.tiktokUsername ||
                            "NIGHTFALL DEVILS Member",

                        email: email,

                        role: role,

                        admin: isAdmin,

                        active:
                            member.active !== false,

                        createdAt:
                            FieldValue.serverTimestamp(),

                        updatedAt:
                            FieldValue.serverTimestamp()
                    },
                    {
                        merge: true
                    }
                );

            // ==============================
            // UPDATE AUTH STATUS
            // ==============================

            if (shouldDisable) {

                await auth.updateUser(
                    userRecord.uid,
                    {
                        disabled: true
                    }
                );

            }

            console.log(
                `Old member successfully linked: ${memberId} → ${userRecord.uid}`
            );

            return {
                success: true,

                memberId: memberId,

                uid: userRecord.uid,

                email: email,

                message:
                    "Old member record successfully linked to Firebase Authentication."
            };

        } catch (error) {

            console.error(
                "Old member linking failed:",
                error
            );

            throw new HttpsError(
                "internal",
                error.message ||
                "Failed to link old member account."
            );
        }
    }
);
exports.bootstrapAdmin = onCall(
    async (request) => {

        if (!request.auth) {
            throw new HttpsError(
                "unauthenticated",
                "You must be logged in first."
            );
        }

        const email =
            String(request.auth.token.email || "")
                .trim()
                .toLowerCase();

        // ONLY THIS ACCOUNT CAN BE BOOTSTRAPPED
        if (email !== "nightfalldevils@gmail.com") {
            throw new HttpsError(
                "permission-denied",
                "This account is not authorized to become administrator."
            );
        }

        const uid = request.auth.uid;

        await auth.setCustomUserClaims(uid, {
            admin: true,
            role: "ADMIN",
            memberId: null
        });

        await db
            .collection("users")
            .doc(uid)
            .set(
                {
                    uid: uid,
                    email: email,
                    role: "ADMIN",
                    admin: true,
                    active: true,
                    updatedAt: FieldValue.serverTimestamp()
                },
                {
                    merge: true
                }
            );

        return {
            success: true,
            message: "Administrator permission successfully granted."
        };
    }
);
